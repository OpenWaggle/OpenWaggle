/**
 * `openwaggle setup`, `uninstall` and `providers` are inlined into `index.js` and `cli-main.js`
 * (PR #719), and only their `import()` in `command-cli-entry.ts` keeps their modules from running
 * when another command, a window or a Host starts. This probe runs the built bundles under V8
 * coverage and fails when a start evaluated a module of `src/main/adapters/server-cli/`, when a
 * run evaluated none of the modules it must (so the probe would see nothing), or when a run could
 * not be measured:
 * - `cli-main.js`, the standalone build's commands, runs on Node to its end, as a server runs it
 *   through `cli-boot.js`: `--version` must evaluate `command-cli-entry.ts` and none of the server
 *   CLI, and `setup --help` must evaluate `server-cli-api.ts`;
 * - `index.js`, the desktop binary, needs a real Electron to start a window or run a command: under
 *   stubs, `app.getPath` answers with a stub and every such start throws. So this half sees the
 *   load only: `openwaggle --version` loaded under the startup probe's stubs
 *   (main-bundle-startup-externals.ts), and the macrotask after it, must evaluate
 *   `command-cli-entry.ts` and none of the server CLI.
 */
import { execFileSync } from 'node:child_process'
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
/** The only module that imports the server CLI, and it runs at every start: the probe must see it. */
const COMMANDS_ENTRY = 'src/main/command-cli-entry.ts'

const RUN_TIMEOUT_MS = 60_000

export interface ServerCliProbeRun {
  /** The bundle file and the arguments it ran with. */
  readonly label: string
  /** Whether this run is the server CLI's own route, which may evaluate it. */
  readonly route: boolean
  /** Source modules the run must evaluate, which shows the probe sees code run. */
  readonly required: readonly string[]
  readonly evaluated: readonly string[]
  /** Why the run could not be measured, or null. */
  readonly error: string | null
}

/** Runs `run` with a throwaway HOME and coverage folder, and returns what `bundle` evaluated. */
function withCoverage(bundle: string, run: (home: string, coverage: string) => void) {
  const home = mkdtempSync(path.join(tmpdir(), 'main-bundle-server-cli-'))
  try {
    const coverage = path.join(home, 'coverage')
    run(home, coverage)
    return bundleEvaluatedSources(bundle, coverage)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/** `node cli-boot.js <argv>` to its end, as a server runs the standalone build's commands. */
function runStandaloneCli(directory: string, argv: readonly string[], route: boolean) {
  const evaluated = withCoverage(path.join(directory, CLI_MAIN_FILE_NAME), (home, coverage) => {
    execFileSync(nodeRuntime().execPath, [path.join(directory, CLI_BOOT_FILE_NAME), ...argv], {
      stdio: 'ignore',
      timeout: RUN_TIMEOUT_MS,
      env: {
        PATH: scriptEnv().PATH ?? '',
        HOME: home,
        USERPROFILE: home,
        TMPDIR: home,
        OPENWAGGLE_USER_DATA_DIR: path.join(home, 'user-data'),
        NODE_V8_COVERAGE: coverage,
      },
    })
  })
  const run: ServerCliProbeRun = {
    label: `${CLI_MAIN_FILE_NAME} ${argv.join(' ')}`,
    route,
    required: route ? [SERVER_CLI_ENTRY] : [COMMANDS_ENTRY],
    evaluated,
    error: null,
  }
  return run
}

/**
 * Loads `index.js` under the startup probe's stubs with `argv` as a packaged binary gets it, and
 * waits one macrotask, so work its load queued (an `await import()`) counts too.
 */
function loadDesktopBundle(directory: string, argv: readonly string[]) {
  const bundle = path.join(directory, MAIN_ENTRY_CHUNK)
  let error: string | null = null
  const evaluated = withCoverage(bundle, (_home, coverage) => {
    const [result] = probeStartupExternals(bundle, [argv], {
      environment: { NODE_V8_COVERAGE: coverage },
      settle: true,
      packagedArguments: true,
    })
    error = result?.error ?? null
  })
  const run: ServerCliProbeRun = {
    label: `${MAIN_ENTRY_CHUNK} ${argv.join(' ')}`,
    route: false,
    required: [COMMANDS_ENTRY],
    evaluated,
    error,
  }
  return run
}

/** Every run of the probe over the built main bundle in `directory` (`out/main`). */
export function probeServerCliEvaluation(directory: string) {
  return [
    runStandaloneCli(directory, ['--version'], false),
    runStandaloneCli(directory, ['setup', '--help'], true),
    loadDesktopBundle(directory, ['--version']),
  ]
}

/** What a run's outcome breaks: a start that evaluated the server CLI, a probe that saw nothing. */
function runFailures(run: ServerCliProbeRun) {
  if (run.error !== null) return [`\`${run.label}\` could not be measured: ${run.error}`]
  const missing = run.required.filter((source) => !run.evaluated.includes(source))
  const reached = run.route
    ? []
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
          `\`${run.label}\` evaluates ${reached.join(', ')}; command-cli-entry.ts must load the ` +
            'server CLI commands with import() on their own route only.',
        ]),
  ]
}

/** Failures for `check:main-bundle`, from every run of the probe. */
export function serverCliEvaluationFailures(runs: readonly ServerCliProbeRun[]) {
  return runs.flatMap(runFailures)
}
