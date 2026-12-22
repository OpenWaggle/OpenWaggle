/**
 * The unit tests `bun run verify`, and so the pre-push hook, runs before a push: only those the
 * files changed since the merge base with origin/main need (committed, staged, unstaged or
 * untracked). CI runs every tier on the pushed commit, and `bun run test:unit` still runs the
 * whole tier, so the hook trades the tests no change names for a push that takes seconds (ADR 0098).
 *
 *   bun --bun scripts/check/affected-unit-tests.ts [--base <ref>] [--list] [<file>...]
 *
 * `--list` prints the test files the selection runs instead of running them. Files given on the
 * command line replace the changed files, so `--list scripts/install.sh` shows what a change to
 * that file would run.
 *
 * - No merge base with the base (no origin/main, say): the whole tier, never nothing.
 * - No changed file: nothing runs, and the step passes.
 * - A change to `bun.lock`, `bunfig.toml` or `patches/`: the whole tier, since the module graph
 *   stops at node_modules. Vitest itself runs the whole tier for a change to a `package.json`,
 *   the tier config or a file it imports, or a setup file.
 * - TypeScript under `src/` or `packages/`: the tests that import it, found through Vitest's module
 *   graph as `vitest related` finds them. The graph follows a literal dynamic import such as
 *   `import('./x')`, not a computed one.
 * - Any other file, deletions included (a script, a workflow, a doc, a shell installer): the unit
 *   test files whose source text holds its full repository path, such as `scripts/install.sh` or
 *   `.github/workflows/ci.yml`, besides the graph's own answer for it. A test that reads a file
 *   from disk names it that way, and the module graph does not see the read. The basename alone
 *   is not enough to count: measured over the repository's 2,122 such files and 3,250 unit test
 *   files, it selected 1.47 test files per changed file against 0.24 for the full path, every
 *   `package.json` 91 and every `README.md` 39, nearly all of them tests that never read it.
 *
 * What this misses, and CI catches: a test that finds the files it reads by a glob or a directory
 * (every `SKILL.md`, every ADR, every workflow) or builds the path from parts
 * (`path.join('scripts', 'install.sh')`, `new URL('../install.sh', import.meta.url)`), a test that
 * reads TypeScript under `src/` or `packages/` as text without importing it, a module loaded
 * through a computed import specifier (`import(variable)`, `vi.importActual(variable)`), and a
 * test that fails only next to files this run leaves out.
 */
import path from 'node:path'
import micromatch from 'micromatch'
import { DEFAULT_BASE } from './arguments'
import { listChangedFiles, listRepositoryFiles, readFiles } from './repository-files'
import { isInvokedDirectly } from '../support/direct-invocation'

const UNIT_CONFIG = 'vitest.unit.config.ts'

/** Changes the module graph cannot follow into a test, so they run the whole tier. */
const WHOLE_TIER_FILES = ['bun.lock', 'bunfig.toml', 'patches/**']

/** Files whose dependents the module graph finds: TypeScript the tests import. */
const IMPORTED_SOURCE_FILES = ['{src,packages}/**/*.{ts,tsx,mts,cts}']

/**
 * Every unit test file. The tier config's `include` decides which of them Vitest runs, so a file
 * this matches outside it is read and then ignored.
 */
const UNIT_TEST_FILES = ['**/*.unit.test.ts']

const SCRIPT_ARGUMENTS_START = 2

export type UnitTestSelection =
  | { readonly kind: 'whole-tier'; readonly reason: string }
  | { readonly kind: 'none' }
  /** Run the tests that depend on these files, and these files when they are tests. */
  | { readonly kind: 'related'; readonly files: readonly string[] }

/** The unit test files of the repository and their source text, by repository path. */
export type ReadUnitTests = () => Promise<ReadonlyMap<string, string>>

function matches(file: string, globs: readonly string[]) {
  return micromatch.isMatch(file, [...globs], { dot: true })
}

/** The unit test files whose source text names one of `files` by its repository path. */
function testsNaming(files: readonly string[], unitTests: ReadonlyMap<string, string>) {
  return [...unitTests]
    .filter(([, source]) => files.some((file) => source.includes(file)))
    .map(([test]) => test)
}

/**
 * Which unit tests to run for the changed files (repository paths, deletions included), or
 * `undefined` when the merge base could not be found. `readUnitTests` is called only when a
 * changed file is one the module graph cannot follow.
 */
export async function selectUnitTests(
  changedFiles: readonly string[] | undefined,
  readUnitTests: ReadUnitTests,
) {
  if (changedFiles === undefined) {
    return {
      kind: 'whole-tier',
      reason: 'no merge base to compare with',
    } satisfies UnitTestSelection
  }
  if (changedFiles.length === 0) return { kind: 'none' } satisfies UnitTestSelection
  const wholeTier = changedFiles.find((file) => matches(file, WHOLE_TIER_FILES))
  if (wholeTier !== undefined) {
    return { kind: 'whole-tier', reason: `${wholeTier} changed` } satisfies UnitTestSelection
  }
  const readFromDisk = changedFiles.filter((file) => !matches(file, IMPORTED_SOURCE_FILES))
  const naming = readFromDisk.length > 0 ? testsNaming(readFromDisk, await readUnitTests()) : []
  return {
    kind: 'related',
    files: [...new Set([...changedFiles, ...naming])],
  } satisfies UnitTestSelection
}

/** Reads every unit test file in the working tree. */
async function readRepositoryUnitTests() {
  return readFiles((await listRepositoryFiles()).filter((file) => matches(file, UNIT_TEST_FILES)))
}

/** One line for the step's log: what runs and why. */
function describeSelection(selection: UnitTestSelection, changedCount: number) {
  if (selection.kind === 'whole-tier') return `unit tests: the whole tier (${selection.reason})`
  if (selection.kind === 'none') return 'unit tests: no file changed since the merge base'
  return `unit tests: those affected by ${String(changedCount)} changed files`
}

export interface AffectedUnitTestsOptions {
  readonly base: string
  readonly list: boolean
  /** Files to select for instead of those changed since the merge base. */
  readonly files: readonly string[]
}

export function parseArguments(argv: readonly string[]) {
  let base = DEFAULT_BASE
  let list = false
  const files: string[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === undefined) continue
    if (argument === '--base') {
      base = argv[index + 1] ?? DEFAULT_BASE
      index += 1
      continue
    }
    if (argument === '--list') {
      list = true
      continue
    }
    files.push(argument)
  }
  return { base, list, files } satisfies AffectedUnitTestsOptions
}

async function changedSince(base: string) {
  try {
    return await listChangedFiles(base, process.cwd(), { includeDeleted: true })
  } catch {
    return undefined
  }
}

function vitestOptions(selection: UnitTestSelection) {
  const related =
    selection.kind === 'related'
      ? { related: selection.files.map((file) => path.resolve(file)), passWithNoTests: true }
      : {}
  return { config: UNIT_CONFIG, run: true, watch: false, ...related }
}

async function runVitest(selection: UnitTestSelection) {
  const { startVitest } = await import('vitest/node')
  const vitest = await startVitest([], vitestOptions(selection))
  await vitest.close()
}

/** Prints the test files the selection would run, as repository paths. */
async function listTests(selection: UnitTestSelection) {
  if (selection.kind === 'none') return
  const { createVitest } = await import('vitest/node')
  const vitest = await createVitest(vitestOptions(selection))
  try {
    const specifications = await vitest.getRelevantTestSpecifications()
    const tests = new Set(
      specifications.map((specification) => path.relative(process.cwd(), specification.moduleId)),
    )
    for (const test of [...tests].sort()) console.log(test)
    console.log(`unit tests: ${String(tests.size)} files`)
  } finally {
    await vitest.close()
  }
}

async function main(argv: readonly string[]) {
  const options = parseArguments(argv)
  const changed = options.files.length > 0 ? options.files : await changedSince(options.base)
  const selection = await selectUnitTests(changed, readRepositoryUnitTests)
  console.log(describeSelection(selection, changed?.length ?? 0))
  if (options.list) {
    await listTests(selection)
    return
  }
  if (selection.kind === 'none') return
  await runVitest(selection)
}

if (isInvokedDirectly(import.meta.url)) {
  main(process.argv.slice(SCRIPT_ARGUMENTS_START)).then(
    () => {
      // Vitest leaves handles open after a run, as its own CLI does, so exit with its code.
      process.exit()
    },
    (error: unknown) => {
      console.error(`unit tests: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    },
  )
}
