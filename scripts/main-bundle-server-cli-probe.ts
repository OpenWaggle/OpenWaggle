/**
 * `openwaggle setup`, `uninstall` and `providers` are inlined into `index.js` and `cli-main.js`
 * (PR #719), and only their `import()` in `command-cli-entry.ts` keeps their modules from running
 * when another command, a window or a Host starts. This probe runs the built bundles under V8
 * coverage and fails when a start evaluated a module of `src/main/adapters/server-cli/`:
 * - `cli-main.js`, the standalone build's commands, runs on Node to its end, as a server runs it
 *   through `cli-boot.js`: `--version` must evaluate none of them, and `setup --help` must
 *   evaluate `server-cli-api.ts`, which shows the probe sees them when they do run;
 * - `index.js`, the desktop binary, needs Electron to run a command, so it is loaded under the
 *   startup probe's stubs (main-bundle-startup-externals.ts), which see what it evaluates while
 *   it loads, for each process the startup probe starts.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CLI_BOOT_FILE_NAME, CLI_MAIN_FILE_NAME } from '../src/main/host-main-file'
import { bundleEvaluatedSources } from './main-bundle-evaluated-sources'
import { probeStartupExternals, STARTUP_PROBE_ARGUMENTS } from './main-bundle-startup-externals'
import { nodeRuntime } from './support/node-runtime'
import { scriptEnv } from './support/env'

export const SERVER_CLI_SOURCES = 'src/main/adapters/server-cli/'
/** The module every server CLI command loads first: the probe must see it run on their route. */
export const SERVER_CLI_ENTRY = `${SERVER_CLI_SOURCES}server-cli-api.ts`

const RUN_TIMEOUT_MS = 60_000

export interface ServerCliProbeRun {
  /** The bundle file and the arguments it ran with. */
  readonly label: string
  /** Whether this run is the server CLI's own route, which must evaluate it. */
  readonly route: boolean
  readonly evaluated: readonly string[]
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
    evaluated,
  }
  return run
}

/** Loads `index.js` under the startup probe's stubs, once per process the startup probe starts. */
function loadDesktopBundle(directory: string, argv: readonly string[]) {
  const bundle = path.join(directory, 'index.js')
  const evaluated = withCoverage(bundle, (_home, coverage) => {
    probeStartupExternals(bundle, [argv], { NODE_V8_COVERAGE: coverage })
  })
  const run: ServerCliProbeRun = { label: `index.js ${argv.join(' ')}`, route: false, evaluated }
  return run
}

/** Every run of the probe over the built main bundle in `directory` (`out/main`). */
export function probeServerCliEvaluation(directory: string) {
  return [
    runStandaloneCli(directory, ['--version'], false),
    runStandaloneCli(directory, ['setup', '--help'], true),
    ...STARTUP_PROBE_ARGUMENTS.map((argv) => loadDesktopBundle(directory, argv)),
  ]
}

/** Failures for `check:main-bundle`: a start that evaluated the server CLI, or a route that did not. */
export function serverCliEvaluationFailures(runs: readonly ServerCliProbeRun[]) {
  return runs.flatMap((run) => {
    if (run.route) {
      return run.evaluated.includes(SERVER_CLI_ENTRY)
        ? []
        : [
            `\`${run.label}\` evaluated no ${SERVER_CLI_ENTRY}, so the server CLI probe cannot see ` +
              'it run where it must not either; check the coverage and source map it reads.',
          ]
    }
    const reached = run.evaluated.filter((source) => source.startsWith(SERVER_CLI_SOURCES))
    return reached.length === 0
      ? []
      : [
          `\`${run.label}\` evaluates ${reached.join(', ')}; command-cli-entry.ts must load the ` +
            'server CLI commands with import() on their own route only.',
        ]
  })
}
