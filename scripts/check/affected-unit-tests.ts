/**
 * The unit tests `bun run verify`, and so the pre-push hook, runs before a push: only those the
 * files changed since the merge base with origin/main need (committed, staged, unstaged or
 * untracked). CI runs every tier on the pushed commit, and `bun run test:unit` still runs the
 * whole tier, so the hook trades the tests no change names for a push that takes seconds
 * (ADR 0098).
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
 * - Every other changed file, deletions included, selects the union of two sets:
 *   - the tests that import it, found through Vitest's module graph as `vitest related` finds
 *     them, which matters for TypeScript under `src/` and `packages/`. The graph follows a literal
 *     dynamic import such as `import('./x')`, not a computed one.
 *   - the unit test files that name it: their source text holds its full repository path
 *     (`scripts/install.sh`, `.github/workflows/ci.yml`) not followed by more of a path
 *     (`install.sh.bak`, `README.mdx`). A path of two segments or more counts wherever it appears
 *     (`./x`, `${ROOT}/x`, a URL ending in it); a root file such as `README.md` must also start a
 *     path (`../../README.md`, `${root}/README.md`, not `fixtures/x/README.md`). Or it holds
 *     one of its ancestor directories of two segments or more as a whole quoted string literal
 *     (`'.github/workflows'`, `"website/public/screenshots/"`). A test that reads a file or a
 *     directory from disk names it that way (.agents/standards.md, Testing), and the module graph
 *     does not see the read.
 *
 * The basename alone does not count: over the repository's 2,122 files outside the graph and
 * 3,250 unit test files, it selected 1.47 test files per changed file, every `package.json` 91
 * and every `README.md` 39, nearly all of them tests that never read it. A one-segment directory
 * (`'scripts'`, `'docs'`) does not count either, for the same reason. Measured again over the
 * 1,651 tracked files at 48a7e6927 left after removing TypeScript under `src/` and `packages/`,
 * files whose name marks a test (`*.test.ts`, `*.test.tsx`, `*.spec.*`), and `bun.lock`,
 * `bunfig.toml` and `patches/` (which run the whole tier), the full path alone
 * selects 0.31 test files per changed file, and 1.24 with the directory literals. The push of
 * `scripts/install.sh`, `scripts/__tests__/quick-installer-download-retry.unit.test.ts` and
 * `.agents/memory/release-and-ci.md` selects 13. The test sources are read once per run, after
 * the whole-tier checks.
 *
 * What this misses, and CI catches: a test that finds the files it reads by a glob, by a
 * one-segment directory, or by a path built from parts (`path.join('scripts', 'install.sh')`,
 * `new URL('../install.sh', import.meta.url)`), a module loaded through a computed import
 * specifier (`import(variable)`, `vi.importActual(variable)`), a root file named inside a URL
 * (`.../blob/main/README.md`) or after a directory and `../` (`scripts/../README.md`), and a test
 * that fails only next to files this run leaves out. A path of two segments or more may also
 * select a test that holds it only inside a longer path (`tools/scripts/release.sh` names
 * `scripts/release.sh`); that runs a test too many, never too few.
 */
import path from 'node:path'
import micromatch from 'micromatch'
import { DEFAULT_BASE } from './arguments'
import { listChangedFiles, listRepositoryFiles, readFiles } from './repository-files'
import { isInvokedDirectly } from '../support/direct-invocation'

const UNIT_CONFIG = 'vitest.unit.config.ts'

/** Changes the module graph cannot follow into a test, so they run the whole tier. */
const WHOLE_TIER_FILES = ['bun.lock', 'bunfig.toml', 'patches/**']

/**
 * Every unit test file. The tier config's `include` decides which of them Vitest runs, so a file
 * this matches outside it is read and then ignored.
 */
const UNIT_TEST_FILES = ['**/*.unit.test.ts']

/** The fewest segments a directory literal needs to select a test. */
const MINIMUM_DIRECTORY_SEGMENTS = 2
const QUOTES = ["'", '"', '`']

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

/** `file`'s ancestor directories of two segments or more, as quoted literals with and without `/`. */
function directoryLiterals(file: string) {
  const segments = file.split('/').slice(0, -1)
  const directories = segments
    .map((_segment, index) => segments.slice(0, index + 1).join('/'))
    .filter((directory) => directory.split('/').length >= MINIMUM_DIRECTORY_SEGMENTS)
  return directories.flatMap((directory) =>
    QUOTES.flatMap((quote) => [`${quote}${directory}${quote}`, `${quote}${directory}/${quote}`]),
  )
}

/** A character that can sit inside a repository path, so a match after one is part of a longer path. */
const PATH_CHARACTER = /[\w./-]/u

/**
 * What may come right before a root file's name: the start of the text or a character that is not
 * part of a path, then any `./` or `../` prefixes, then a `/` that ends a root or variable
 * (`'/README.md'`, `${root}/README.md`). A `/` after a directory name, as in
 * `fixtures/x/README.md`, does not qualify.
 */
const ROOT_FILE_PREFIX = /(?:^|[^\w./-])(?:\.{1,2}\/)*\/?$/u

/** Whether the text from `end` on continues the path, as `README.mdx` or `install.sh.bak` would. */
function continuesPath(source: string, end: number) {
  const after = source[end]
  if (after === undefined) return false
  if (/[\w-]/u.test(after)) return true
  return after === '.' && /\w/u.test(source[end + 1] ?? '')
}

/** Whether a root file's name at `index` starts a path rather than ending a longer one. */
function startsPath(source: string, index: number) {
  const before = source[index - 1]
  if (before === undefined || !PATH_CHARACTER.test(before)) return true
  return ROOT_FILE_PREFIX.test(source.slice(0, index))
}

/**
 * Whether `source` holds `file`'s full path, not followed by more of a path. A path of two
 * segments or more counts wherever it appears (`./scripts/install.sh`, `${ROOT}/.github/...`, a
 * URL ending in it). A root file such as `README.md` must also start a path, so that
 * `fixtures/x/README.md` does not name it.
 */
function namesPath(source: string, file: string) {
  const rootFile = !file.includes('/')
  for (let index = source.indexOf(file); index !== -1; index = source.indexOf(file, index + 1)) {
    if (continuesPath(source, index + file.length)) continue
    if (!rootFile || startsPath(source, index)) return true
  }
  return false
}

/** Whether `source` names `file`: its full path, or an ancestor directory as a quoted literal. */
function namesFile(source: string, file: string) {
  return (
    namesPath(source, file) || directoryLiterals(file).some((literal) => source.includes(literal))
  )
}

/** The unit test files whose source text names one of `files`. */
function testsNaming(files: readonly string[], unitTests: ReadonlyMap<string, string>) {
  return [...unitTests]
    .filter(([, source]) => files.some((file) => namesFile(source, file)))
    .map(([test]) => test)
}

/**
 * Which unit tests to run for the changed files (repository paths, deletions included), or
 * `undefined` when the merge base could not be found. `readUnitTests` is called at most once,
 * and only when the selection depends on the tests' source text.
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
  const naming = testsNaming(changedFiles, await readUnitTests())
  return {
    kind: 'related',
    files: [...new Set([...changedFiles, ...naming])],
  } satisfies UnitTestSelection
}

/** Reads every unit test file in the working tree at `cwd`, by repository path. */
export async function readRepositoryUnitTests(cwd = process.cwd()) {
  const tests = (await listRepositoryFiles(cwd)).filter((file) => matches(file, UNIT_TEST_FILES))
  return readFiles(tests, cwd)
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

/** `file`, typed relative to `cwd` or absolute, as a repository path with `/` separators. */
function repositoryPath(file: string, cwd: string) {
  return path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join('/')
}

/** The command line; `cwd` is the repository root the positional files are relative to. */
export function parseArguments(argv: readonly string[], cwd = process.cwd()) {
  let base = DEFAULT_BASE
  let list = false
  const files: string[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === undefined) continue
    if (argument === '--base') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--base needs a ref')
      base = value
      index += 1
      continue
    }
    if (argument === '--list') {
      list = true
      continue
    }
    if (argument.startsWith('--')) throw new Error(`unknown option ${argument}`)
    files.push(repositoryPath(argument, cwd))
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
  const selection = await selectUnitTests(changed, () => readRepositoryUnitTests())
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
