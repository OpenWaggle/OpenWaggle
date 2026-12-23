/**
 * `openwaggle setup`, `uninstall` and `providers` are inlined into `index.js` and `cli-main.js`
 * (PR #719), and only their `import()` in `command-cli-entry.ts` keeps their modules from running
 * when another command, a window or a Host starts; the standalone build's `openwaggle update` is
 * inlined into `cli-main.js` only, behind an `import()` in `node-command-entry.ts` (PR #723). This
 * probe runs the built bundles under V8 coverage and fails when a start evaluated a module of
 * `src/main/adapters/server-cli/`, when a command's route evaluated another command's entry, when
 * a run evaluated none of the modules it must (so the probe would see nothing), or when a run
 * could not be measured:
 * - `cli-main.js`, the standalone build's commands, runs on Node to its end, as a server runs it
 *   through `cli-boot.js`: `--version` must evaluate `command-cli-entry.ts` and none of the server
 *   CLI, `setup --help` must evaluate `server-cli-api.ts` and not `standalone-update-cli.ts`, and
 *   `update --help` the reverse. It is skipped on Windows, where no check has run it yet
 *   (standaloneCliSkipReason); Linux CI and macOS run the same bundle code;
 * - `index.js`, the desktop binary, needs a real Electron to start a window or run a command: under
 *   stubs, `app.getPath` answers with a stub and every such start throws. So this half sees the
 *   load only: `openwaggle --version` loaded under the startup probe's stubs
 *   (main-bundle-startup-externals.ts), and the macrotask after it, must evaluate
 *   `command-cli-entry.ts` and none of the server CLI.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CLI_BOOT_FILE_NAME, CLI_MAIN_FILE_NAME } from '../src/main/host-main-file'
import { bundleEvaluatedSources } from './main-bundle-evaluated-sources'
import { MAIN_ENTRY_CHUNK } from './main-bundle-graph'
import { probeStartupExternals } from './main-bundle-startup-externals'
import { nodeRuntime } from './support/node-runtime'
import { scriptEnv } from './support/env'

export const SERVER_CLI_SOURCES = 'src/main/adapters/server-cli/'
/** The module every server CLI command loads first: the probe must see it run on their route. */
export const SERVER_CLI_ENTRY = `${SERVER_CLI_SOURCES}server-cli-api.ts`
/** The module `update` loads first, on the standalone build's route only. */
export const STANDALONE_UPDATE_ENTRY = `${SERVER_CLI_SOURCES}standalone-update-cli.ts`
/**
 * The module that imports the server CLI's other commands, and it runs at every start: the probe
 * must see it.
 */
const COMMANDS_ENTRY = 'src/main/command-cli-entry.ts'

const RUN_TIMEOUT_MS = 60_000

export interface ServerCliProbeRun {
  /** The bundle file and the arguments it ran with. */
  readonly label: string
  /** Whether this run is the server CLI's own route, which may evaluate it. */
  readonly route: boolean
  /** Source modules the run must evaluate, which shows the probe sees code run. */
  readonly required: readonly string[]
  /**
   * Server CLI modules a route run must not evaluate: another command's entry, which shows its
   * `import()` pulled in that command too. A run that is not a route has none listed: it must not
   * evaluate any module of `src/main/adapters/server-cli/` at all.
   */
  readonly forbidden: readonly string[]
  readonly evaluated: readonly string[]
  /** Why the run could not be measured, or null. */
  readonly error: string | null
}

/**
 * Why the real standalone run is skipped on `platform`, or null. Its child gets a bare environment,
 * and on Windows Node also needs `SystemRoot`, `TEMP` and the like; no check has run it there yet.
 */
export function standaloneCliSkipReason(platform: NodeJS.Platform) {
  return platform === 'win32'
    ? `${CLI_MAIN_FILE_NAME}'s real run is skipped on Windows, where it has never been checked; ` +
        'Linux CI and macOS run the same bundle code.'
    : null
}

/** Why a child run failed, with what it wrote to stderr, or null when it exited with code 0. */
export function commandRunError(result: {
  readonly status: number | null
  readonly signal: NodeJS.Signals | null
  readonly error?: Error
  readonly stderr: string
}) {
  if (result.status === 0 && result.error === undefined) return null
  const cause =
    result.error === undefined
      ? `it exited with code ${String(result.status)}`
      : `${result.error.message}${result.signal === null ? '' : `, signal ${result.signal}`}`
  return `${cause}: ${result.stderr.trim() || 'no stderr'}`
}

/**
 * What a measured run adds to its environment: where V8 writes its coverage, and no compile cache,
 * whose functions V8's coverage reports imprecisely.
 */
export function coverageEnvironment(coverage: string) {
  return { NODE_V8_COVERAGE: coverage, NODE_DISABLE_COMPILE_CACHE: '1' }
}

function errorMessage(thrown: unknown) {
  return thrown instanceof Error ? thrown.message : String(thrown)
}

/**
 * Runs `run` with a throwaway HOME and coverage folder, and returns what `bundle` evaluated, or
 * why it could not tell: the run's own error, or a coverage file or source map it could not read.
 */
function withCoverage(bundle: string, run: (home: string, coverage: string) => string | null) {
  const home = mkdtempSync(path.join(tmpdir(), 'main-bundle-server-cli-'))
  try {
    const coverage = path.join(home, 'coverage')
    const error = run(home, coverage)
    return error === null
      ? { evaluated: bundleEvaluatedSources(bundle, coverage), error }
      : { evaluated: [], error }
  } catch (thrown) {
    return { evaluated: [], error: errorMessage(thrown) }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/**
 * A route of the standalone build's server CLI: the entry its `import()` loads, and the other
 * route's entry, which it must not evaluate. `setup` reaching the updater means `server-cli-api.ts`
 * holds it again, and so does every bundle that holds the other commands (`index.js` too);
 * `update` reaching `server-cli-api.ts` evaluates setup, uninstall and providers on its route.
 */
interface StandaloneRoute {
  readonly entry: string
  readonly forbidden: readonly string[]
}

const SETUP_ROUTE: StandaloneRoute = {
  entry: SERVER_CLI_ENTRY,
  forbidden: [STANDALONE_UPDATE_ENTRY],
}
const UPDATE_ROUTE: StandaloneRoute = {
  entry: STANDALONE_UPDATE_ENTRY,
  forbidden: [SERVER_CLI_ENTRY],
}

/** The runs of `cli-main.js` the probe makes, and the route each one is, or null for none. */
export const STANDALONE_CLI_RUNS: readonly {
  readonly argv: readonly string[]
  readonly route: StandaloneRoute | null
}[] = [
  { argv: ['--version'], route: null },
  { argv: ['setup', '--help'], route: SETUP_ROUTE },
  { argv: ['update', '--help'], route: UPDATE_ROUTE },
]

/** What a run of `cli-main.js` on `routeEntry` (null for none) must and must not evaluate. */
export function standaloneRunExpectations(routeEntry: StandaloneRoute | null) {
  return {
    route: routeEntry !== null,
    required: [routeEntry?.entry ?? COMMANDS_ENTRY],
    forbidden: routeEntry?.forbidden ?? [],
  }
}

/** `node cli-boot.js <argv>` to its end, as a server runs the standalone build's commands. */
function runStandaloneCli(
  directory: string,
  argv: readonly string[],
  routeEntry: StandaloneRoute | null,
) {
  const { evaluated, error } = withCoverage(
    path.join(directory, CLI_MAIN_FILE_NAME),
    (home, coverage) =>
      commandRunError(
        spawnSync(nodeRuntime().execPath, [path.join(directory, CLI_BOOT_FILE_NAME), ...argv], {
          encoding: 'utf8',
          stdio: ['ignore', 'ignore', 'pipe'],
          timeout: RUN_TIMEOUT_MS,
          env: {
            PATH: scriptEnv().PATH ?? '',
            HOME: home,
            USERPROFILE: home,
            TMPDIR: home,
            OPENWAGGLE_USER_DATA_DIR: path.join(home, 'user-data'),
            ...coverageEnvironment(coverage),
          },
        }),
      ),
  )
  const run: ServerCliProbeRun = {
    label: `${CLI_MAIN_FILE_NAME} ${argv.join(' ')}`,
    ...standaloneRunExpectations(routeEntry),
    evaluated,
    error,
  }
  return run
}

/**
 * Loads `index.js` under the startup probe's stubs with `argv` as a packaged binary gets it, and
 * waits one macrotask, so work its load queued (an `await import()`) counts too.
 */
function loadDesktopBundle(directory: string, argv: readonly string[]) {
  const bundle = path.join(directory, MAIN_ENTRY_CHUNK)
  const { evaluated, error } = withCoverage(bundle, (_home, coverage) => {
    const [result] = probeStartupExternals(bundle, [argv], {
      environment: coverageEnvironment(coverage),
      settle: true,
      packagedArguments: true,
    })
    return result?.error ?? null
  })
  const run: ServerCliProbeRun = {
    label: `${MAIN_ENTRY_CHUNK} ${argv.join(' ')}`,
    route: false,
    required: [COMMANDS_ENTRY],
    forbidden: [],
    evaluated,
    error,
  }
  return run
}

/** Every run of the probe over the built main bundle in `directory` (`out/main`), and its skips. */
export function probeServerCliEvaluation(
  directory: string,
  platform: NodeJS.Platform = process.platform,
) {
  const skipped = standaloneCliSkipReason(platform)
  const runs = [
    ...(skipped === null
      ? STANDALONE_CLI_RUNS.map(({ argv, route }) => runStandaloneCli(directory, argv, route))
      : []),
    loadDesktopBundle(directory, ['--version']),
  ]
  return { runs, skipped }
}

/**
 * What a run's outcome breaks: a start that evaluated the server CLI, a route that evaluated
 * another command's entry, a probe that saw nothing.
 */
function runFailures(run: ServerCliProbeRun) {
  if (run.error !== null) return [`\`${run.label}\` could not be measured: ${run.error}`]
  const missing = run.required.filter((source) => !run.evaluated.includes(source))
  const reached = run.route
    ? run.evaluated.filter((source) => run.forbidden.includes(source))
    : run.evaluated.filter((source) => source.startsWith(SERVER_CLI_SOURCES))
  return [
    ...missing.map(
      (source) =>
        `\`${run.label}\` evaluated no ${source}, so the server CLI probe cannot see what runs ` +
        'there either; check the coverage and source map it reads.',
    ),
    ...(reached.length === 0
      ? []
      : [
          `\`${run.label}\` evaluates ${reached.join(', ')}; command-cli-entry.ts and ` +
            'node-command-entry.ts must load the server CLI commands with import() on their own ' +
            'route only.',
        ]),
  ]
}

/** Failures for `check:main-bundle`, from every run of the probe. */
export function serverCliEvaluationFailures(runs: readonly ServerCliProbeRun[]) {
  return runs.flatMap(runFailures)
}
