/**
 * The unit tests `bun run verify` runs before a push: only those affected by the files changed
 * since the merge base with origin/main (committed, staged, unstaged or untracked), found through
 * Vitest's module graph as `vitest related` finds them. The graph follows a literal dynamic
 * import such as `import('./x')`, not a computed one. CI runs every tier on the pushed commit,
 * and `bun run test:unit` still runs the whole tier.
 *
 *   bun --bun scripts/check/affected-unit-tests.ts [--base <ref>]
 *
 * - No merge base with the base (no origin/main, say): the whole tier, never nothing.
 * - No changed file: nothing runs, and the step passes.
 * - A change to `bun.lock`, `bunfig.toml` or `patches/`: the whole tier, since the module graph
 *   stops at node_modules. Vitest itself runs the whole tier for a change to a `package.json`,
 *   the tier config or a file it imports, or a setup file.
 * - A change to any file that is not TypeScript under `src/` or `packages/` adds every unit test
 *   under `scripts/` (about 13 s). Those tests read workflows, actions, docs, configs and scripts
 *   from disk, and a file read from disk is not in the module graph.
 *
 * What this misses, and CI catches: a test outside `scripts/` that reads a file from disk instead
 * of importing it (a fixture, a module's source text, a script it spawns by path), a test under
 * `scripts/` that reads TypeScript under `src/` or `packages/` as text, a module loaded through a
 * computed import specifier (`import(variable)`, `vi.importActual(variable)`), and a test that
 * fails only next to files this run leaves out.
 */
import path from 'node:path'
import micromatch from 'micromatch'
import { DEFAULT_BASE } from './arguments'
import { listChangedFiles, listRepositoryFiles } from './repository-files'
import { isInvokedDirectly } from '../support/direct-invocation'

const UNIT_CONFIG = 'vitest.unit.config.ts'

/** Changes the module graph cannot follow into a test, so they run the whole tier. */
const WHOLE_TIER_FILES = ['bun.lock', 'bunfig.toml', 'patches/**']

/** Files whose dependents the module graph finds: TypeScript the tests import. */
const IMPORTED_SOURCE_FILES = ['{src,packages}/**/*.{ts,tsx,mts,cts}']

/** The unit tests that read repository files from disk. */
const DISK_READING_TESTS = ['scripts/**/*.unit.test.ts']

const SCRIPT_ARGUMENTS_START = 2

export type UnitTestSelection =
  | { readonly kind: 'whole-tier'; readonly reason: string }
  | { readonly kind: 'none' }
  /** Run the tests that depend on these files, and these files when they are tests. */
  | { readonly kind: 'related'; readonly files: readonly string[] }

function matches(file: string, globs: readonly string[]) {
  return micromatch.isMatch(file, [...globs], { dot: true })
}

/**
 * Which unit tests to run for the changed files (repository paths, deletions included), or
 * `undefined` when the merge base could not be found. `repositoryFiles` lists the files that exist.
 */
export function selectUnitTests(
  changedFiles: readonly string[] | undefined,
  repositoryFiles: readonly string[],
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
  const readFromDisk = changedFiles.some((file) => !matches(file, IMPORTED_SOURCE_FILES))
  const diskReadingTests = readFromDisk
    ? repositoryFiles.filter((file) => matches(file, DISK_READING_TESTS))
    : []
  return {
    kind: 'related',
    files: [...new Set([...changedFiles, ...diskReadingTests])],
  } satisfies UnitTestSelection
}

/** One line for the step's log: what runs and why. */
function describeSelection(selection: UnitTestSelection, changedCount: number) {
  if (selection.kind === 'whole-tier') return `unit tests: the whole tier (${selection.reason})`
  if (selection.kind === 'none') return 'unit tests: no file changed since the merge base'
  return `unit tests: those affected by ${String(changedCount)} changed files`
}

function baseArgument(argv: readonly string[]) {
  const index = argv.indexOf('--base')
  return index === -1 ? DEFAULT_BASE : (argv[index + 1] ?? DEFAULT_BASE)
}

async function changedSince(base: string) {
  try {
    return await listChangedFiles(base, process.cwd(), { includeDeleted: true })
  } catch {
    return undefined
  }
}

async function runVitest(selection: UnitTestSelection) {
  const { startVitest } = await import('vitest/node')
  const related =
    selection.kind === 'related'
      ? { related: selection.files.map((file) => path.resolve(file)), passWithNoTests: true }
      : {}
  const vitest = await startVitest([], {
    config: UNIT_CONFIG,
    run: true,
    watch: false,
    ...related,
  })
  await vitest.close()
}

async function main(argv: readonly string[]) {
  const changed = await changedSince(baseArgument(argv))
  const selection = selectUnitTests(changed, await listRepositoryFiles())
  console.log(describeSelection(selection, changed?.length ?? 0))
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
