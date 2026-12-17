/**
 * Workspace file and syntax resource hot paths, base against this tree (ADR 0089 area E): file
 * index, file search, content search over every file, file and page reads, watcher start (native
 * and chokidar, whose start is its initial scan) and the delivery of 1,000 writes, syntax import
 * and catalog read. Each side is bundled from its own source tree with Vite and run under Node in
 * interleaved pairs on one generated fixture.
 *
 *   bun scripts/perf/workspace-files.ts --base <git-ref> [--pairs 5] [--files 50000] [--out file]
 *
 * The base tree is `git archive <ref> src packages`, unpacked under `.tmp/perf-workspace-files/`, so the
 * working tree and its git state are left alone.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { build } from 'vite'
import { summarize } from './lib/perf-stats'

const DEFAULT_PAIRS = 5
const DEFAULT_FILES = 50_000
const FILES_PER_DIRECTORY = 100
const DECIMAL = 10
const USAGE_EXIT_CODE = 2
const ORDERS = 2
const JSON_INDENT = 2
const FIXED_DIGITS = 1
const PERCENT = 100
const ARCHIVE_MAX_BUFFER = 1024 * 1024 * 1024
const FILE_BODY_LINES = 40
const ENTRY = 'scripts/perf/workspace-files/bench-entry.ts'
const ELECTRON_STUB = 'scripts/perf/workspace-files/electron-stub.ts'

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    pairs: { type: 'string' },
    files: { type: 'string' },
    out: { type: 'string' },
  },
})
if (!values.base) {
  process.stderr.write('usage: bun scripts/perf/workspace-files.ts --base <git-ref>\n')
  process.exit(USAGE_EXIT_CODE)
}
const base = values.base
const pairs = Number.parseInt(values.pairs ?? String(DEFAULT_PAIRS), DECIMAL)
const files = Number.parseInt(values.files ?? String(DEFAULT_FILES), DECIMAL)
const repoRoot = process.cwd()
const workRoot = path.join(repoRoot, '.tmp', 'perf-workspace-files')

async function createFixture(root: string) {
  if (existsSync(path.join(root, '.fixture-complete'))) return
  await rm(root, { recursive: true, force: true })
  await mkdir(root, { recursive: true })
  const body = Array.from(
    { length: FILE_BODY_LINES },
    (_, line) => `export const value${String(line)} = ${String(line)}`,
  ).join('\n')
  for (let directory = 0; directory * FILES_PER_DIRECTORY < files; directory += 1) {
    const directoryPath = path.join(root, 'src', `d${String(directory)}`)
    await mkdir(directoryPath, { recursive: true })
    const first = directory * FILES_PER_DIRECTORY
    const last = Math.min(files, first + FILES_PER_DIRECTORY)
    await Promise.all(
      Array.from({ length: last - first }, (_, offset) =>
        writeFile(
          path.join(directoryPath, `file${String(first + offset)}.ts`),
          `// file ${String(first + offset)}\n${body}\n`,
        ),
      ),
    )
  }
  await writeFile(path.join(root, '.gitignore'), '*.log\nbuild-output/\n')
  execFileSync('git', ['init', '-q'], { cwd: root })
  await writeFile(path.join(root, '.fixture-complete'), '')
}

async function bundle(label: string, tree: string) {
  const outDir = path.join(workRoot, label)
  await build({
    configFile: false,
    logLevel: 'warn',
    root: tree,
    resolve: {
      alias: {
        '@shared': path.join(tree, 'src/shared'),
        '@openwaggle/extension-sdk': path.join(tree, 'packages/extension-sdk/src'),
        '@openwaggle/pi-waggle': path.join(tree, 'packages/pi-waggle/src'),
        '@openwaggle/waggle-core': path.join(tree, 'packages/waggle-core/src'),
        electron: path.join(repoRoot, ELECTRON_STUB),
      },
    },
    build: {
      ssr: path.join(tree, ENTRY),
      outDir,
      emptyOutDir: true,
      minify: false,
      target: 'node24',
      rolldownOptions: { output: { format: 'es', entryFileNames: 'entry.mjs' } },
    },
  })
  return path.join(outDir, 'entry.mjs')
}

async function baseTree() {
  const tree = path.join(workRoot, 'base-tree')
  await rm(tree, { recursive: true, force: true })
  await mkdir(tree, { recursive: true })
  const archive = execFileSync('git', ['archive', base, 'src', 'packages'], {
    maxBuffer: ARCHIVE_MAX_BUFFER,
  })
  execFileSync('tar', ['-x', '-C', tree], { input: archive })
  await mkdir(path.dirname(path.join(tree, ENTRY)), { recursive: true })
  await copyFile(path.join(repoRoot, ENTRY), path.join(tree, ENTRY))
  // A base from before ADR 0089 has no platform services to install: the entry's import of them
  // resolves to an empty module there.
  const install = path.join(tree, 'src/main/install-node-platform-services.ts')
  if (!existsSync(install)) await writeFile(install, 'export {}\n')
  return tree
}

function runOnce(entry: string, fixture: string, scratch: string) {
  const result = spawnSync('node', [entry, fixture, scratch], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`${entry} failed (${String(result.status)}): ${result.stderr}`)
  }
  const line = result.stdout.trim().split('\n').at(-1) ?? '{}'
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`no result: ${line}`)
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, number] => typeof entry[1] === 'number',
    ),
  )
}

const fixture = path.join(os.tmpdir(), `openwaggle-workspace-files-${String(files)}`)
await createFixture(fixture)
const fixtureRoot = await realpath(fixture)
const scratch = path.join(os.tmpdir(), 'openwaggle-workspace-files-scratch')
await mkdir(scratch, { recursive: true })
const entries = {
  base: await bundle('base', await baseTree()),
  head: await bundle('head', repoRoot),
}
const runs: Record<'base' | 'head', Record<string, number>[]> = { base: [], head: [] }
for (let pair = 0; pair < pairs; pair += 1) {
  const order: ('base' | 'head')[] = pair % ORDERS === 0 ? ['base', 'head'] : ['head', 'base']
  for (const label of order) {
    const result = runOnce(entries[label], fixtureRoot, scratch)
    runs[label].push(result)
    process.stdout.write(`pair ${String(pair + 1)} ${label} ${JSON.stringify(result)}\n`)
  }
}
const metrics = Object.keys(runs.base[0] ?? {})
const table = metrics.map((metric) => {
  const before = summarize(runs.base.map((run) => run[metric]))
  const after = summarize(runs.head.map((run) => run[metric]))
  const change =
    before.median && after.median !== null
      ? ((after.median - before.median) / before.median) * PERCENT
      : null
  return { metric, before, after, changePercent: change }
})
process.stdout.write('\nmetric | base median (p90) | head median (p90) | change\n')
for (const row of table) {
  process.stdout.write(
    `${row.metric} | ${String(row.before.median?.toFixed(FIXED_DIGITS))} (${String(row.before.p90?.toFixed(FIXED_DIGITS))}) | ` +
      `${String(row.after.median?.toFixed(FIXED_DIGITS))} (${String(row.after.p90?.toFixed(FIXED_DIGITS))}) | ` +
      `${row.changePercent === null ? '-' : `${row.changePercent.toFixed(FIXED_DIGITS)}%`}\n`,
  )
}
if (values.out) {
  await writeFile(
    values.out,
    `${JSON.stringify({ base, files, pairs, runs, table }, null, JSON_INDENT)}\n`,
  )
}
