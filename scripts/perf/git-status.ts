/**
 * Git status hot path of ADR 0089: `git status` and `git diff --numstat` through `runGit`, and the
 * Changes panel's whole refresh through `getGitStatus`, timed on Node as the app runs them.
 *
 *   bun run perf:git-status --repo <path> [--runs 200]
 *     [--refresh-runs 50] [--out <file.json>]
 *   bun run perf:git-status --make-fixture <dir>
 *     [--files 50000]
 *
 * The first form prints p50 and p95 per operation and writes every sample to `--out`. Compare two
 * builds by bundling this script on each and running the bundles in turns on the same machine.
 * The second form makes a repository of `--files` committed files with some edited and some new,
 * the large tree the status path is measured on.
 */
import '../../src/main/install-node-platform-services'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { runGit } from '../../src/main/adapters/git/run-git'
import { getGitStatus } from '../../src/main/services/git/status-service'
import { quantile } from './lib/perf-stats'

const DEFAULT_RUNS = 200
const DEFAULT_REFRESH_RUNS = 50
const DEFAULT_FIXTURE_FILES = 50_000
const FILES_PER_FOLDER = 500
const EDITED_FILES = 20
const NEW_FILES = 10
const WARM_UP_RUNS = 5
const DECIMAL = 10
const P50 = 0.5
const P95 = 0.95
const ROUNDING = 100
const USAGE_EXIT_CODE = 2

const { values } = parseArgs({
  options: {
    repo: { type: 'string' },
    runs: { type: 'string' },
    'refresh-runs': { type: 'string' },
    out: { type: 'string' },
    'make-fixture': { type: 'string' },
    files: { type: 'string' },
  },
})

function count(value: string | undefined, fallback: number) {
  return value === undefined ? fallback : Number.parseInt(value, DECIMAL)
}

async function git(cwd: string, args: string[]) {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
}

async function makeFixture(directory: string, files: number) {
  await mkdir(directory, { recursive: true })
  await git(directory, ['init', '--quiet'])
  for (let index = 0; index < files; index += 1) {
    const folder = path.join(directory, `folder-${Math.floor(index / FILES_PER_FOLDER)}`)
    if (index % FILES_PER_FOLDER === 0) await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, `file-${index}.txt`), `line of file ${index}\n`)
  }
  await git(directory, ['add', '--all'])
  await git(directory, [
    '-c',
    'user.name=perf',
    '-c',
    'user.email=perf@example.invalid',
    'commit',
    '--quiet',
    '--message',
    'fixture',
  ])
  for (let index = 0; index < EDITED_FILES; index += 1) {
    const folder = path.join(directory, `folder-${Math.floor(index / FILES_PER_FOLDER)}`)
    await writeFile(path.join(folder, `file-${index}.txt`), `edited line of file ${index}\n`)
  }
  for (let index = 0; index < NEW_FILES; index += 1) {
    await writeFile(path.join(directory, `new-${index}.txt`), `new file ${index}\n`)
  }
}

async function time(runs: number, operation: () => Promise<unknown>) {
  for (let index = 0; index < WARM_UP_RUNS; index += 1) await operation()
  const samples: number[] = []
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now()
    await operation()
    samples.push(performance.now() - started)
  }
  return samples
}

function rounded(value: number | null) {
  return value === null ? null : Math.round(value * ROUNDING) / ROUNDING
}

async function measure(repo: string, runs: number, refreshRuns: number) {
  const samples = {
    status: await time(runs, () => runGit(repo, ['status', '--porcelain=v2'])),
    diffNumstat: await time(runs, () => runGit(repo, ['diff', '--numstat'])),
    changesRefresh: await time(refreshRuns, () => getGitStatus(repo)),
  }
  for (const [name, values] of Object.entries(samples)) {
    console.log(
      `${name}: p50 ${rounded(quantile(values, P50))} ms, p95 ${rounded(quantile(values, P95))} ms (${values.length} runs)`,
    )
  }
  if (values.out !== undefined) await writeFile(values.out, JSON.stringify(samples))
}

async function main() {
  if (values['make-fixture'] !== undefined) {
    await makeFixture(values['make-fixture'], count(values.files, DEFAULT_FIXTURE_FILES))
    return
  }
  if (values.repo === undefined) {
    console.error('Usage: git-status.ts --repo <path> [--runs n] [--refresh-runs n] [--out file]')
    process.exit(USAGE_EXIT_CODE)
  }
  await measure(
    values.repo,
    count(values.runs, DEFAULT_RUNS),
    count(values['refresh-runs'], DEFAULT_REFRESH_RUNS),
  )
}

await main()
