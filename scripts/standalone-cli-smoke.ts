/**
 * Runs the standalone build's `openwaggle` (ADR 0095) on Node from the built `out/main`, as a
 * server runs it with no Electron installed: through its boot entry (`out/main/cli-boot.js`), with
 * a profile of its own. It checks that `--version` and `status --json` answer, that `host start`
 * starts a Host on the same Node, that `hive list` reaches it, that `host run` beside it fails for
 * systemd to retry, that `host stop` stops it, and that `host run` serves in the foreground until
 * SIGTERM ends it with code 0. A check that fails stops the Host it started.
 *
 *   bun scripts/standalone-cli-smoke.ts <node executable>
 *
 * Run `bunx electron-vite build` first.
 */
import '../src/main/install-node-platform-services'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/process'
import {
  CLI_BOOT_FILE_NAME,
  SERVICE_HOST_PROFILE_OWNED_EXIT_CODE,
} from '../src/main/host-main-file'
import { PlatformServicesLive } from '../src/main/platform/platform-services'
import { runWhenInvokedDirectly } from './support/direct-invocation'

const FIRST_USER_ARGUMENT_INDEX = 2
const COMMAND_DEADLINE_MS = 60_000
const STATUS_INTERVAL_MS = 250
const STOP_DEADLINE_MS = 30_000
/** Past a never-adopted Host's orphan deadline, which a service Host must outlive. */
const SERVICE_HOLD_MS = 12_000

export class StandaloneCliSmokeError extends Data.TaggedError('StandaloneCliSmokeError')<{
  readonly message: string
}> {}

const StatusResponse = Schema.Struct({
  result: Schema.Struct({
    version: Schema.String,
    host: Schema.Struct({ state: Schema.String }),
  }),
})
const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(StatusResponse))

/**
 * What every command of the smoke runs with: its profile and temp folder, and none of an agent
 * shell's markers, which make a command refuse the user's own access.
 */
export function standaloneCliEnvironment(input: {
  readonly userDataRoot: string
  readonly temporaryRoot: string
}) {
  return {
    OPENWAGGLE_USER_DATA_DIR: input.userDataRoot,
    OPENWAGGLE_HOST_TMPDIR: input.temporaryRoot,
    OPENWAGGLE_AGENT_RUN: undefined,
    ELECTRON_RUN_AS_NODE: undefined,
  }
}

interface SmokeCli {
  readonly node: string
  readonly script: string
  readonly env: ReturnType<typeof standaloneCliEnvironment>
}

/** Runs one command to its end: its exit code and stdout. */
const runCommand = (cli: SmokeCli, args: readonly string[]) =>
  Effect.scoped(
    Effect.gen(function* () {
      const command = yield* ChildProcess.make(cli.node, [cli.script, ...args], {
        env: cli.env,
        extendEnv: true,
        stdout: 'pipe',
        stderr: 'inherit',
      })
      const [stdout, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(command.stdout)), command.exitCode],
        { concurrency: 'unbounded' },
      )
      return { stdout, exitCode: Number(exitCode) }
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(COMMAND_DEADLINE_MS),
      orElse: () =>
        Effect.fail(
          new StandaloneCliSmokeError({
            message: `openwaggle ${args.join(' ')} did not end within ${COMMAND_DEADLINE_MS} ms.`,
          }),
        ),
    }),
  )

const expectSuccess = (cli: SmokeCli, args: readonly string[]) =>
  Effect.gen(function* () {
    const result = yield* runCommand(cli, args)
    if (result.exitCode !== 0) {
      return yield* new StandaloneCliSmokeError({
        message: `openwaggle ${args.join(' ')} exited with code ${result.exitCode}; expected 0.`,
      })
    }
    return result.stdout
  })

const hostState = (cli: SmokeCli) =>
  expectSuccess(cli, ['status', '--json']).pipe(
    Effect.flatMap(decodeStatus),
    Effect.map((status) => status.result.host.state),
  )

/** Asks `status` until the Host is running, failing when `isRunning` turns false first. */
const awaitRunningHost = (cli: SmokeCli, isRunning: Effect.Effect<boolean, unknown>) =>
  Effect.gen(function* () {
    const deadline = Date.now() + COMMAND_DEADLINE_MS
    while (Date.now() < deadline) {
      if (!(yield* isRunning)) {
        return yield* new StandaloneCliSmokeError({
          message: 'openwaggle host run exited before its Host answered.',
        })
      }
      if ((yield* hostState(cli)) === 'running') return
      yield* Effect.sleep(Duration.millis(STATUS_INTERVAL_MS))
    }
    return yield* new StandaloneCliSmokeError({
      message: `openwaggle host run did not serve within ${COMMAND_DEADLINE_MS} ms.`,
    })
  })

/** Stops a Host a command started on demand, whatever stopped the check that started it. */
const stopOnDemandHost = (cli: SmokeCli) =>
  runCommand(cli, ['host', 'stop', '--wait', '--json']).pipe(Effect.ignore)

/**
 * `host start`, `hive list`, then `host stop --wait`: the Host a command starts on demand. While
 * it runs, `host run` must fail with SERVICE_HOST_PROFILE_OWNED_EXIT_CODE, so systemd's
 * `Restart=on-failure` tries again once that Host is gone (ADR 0095).
 */
const checkHostOnDemand = (cli: SmokeCli) =>
  Effect.gen(function* () {
    yield* expectSuccess(cli, ['host', 'start', '--json'])
    if ((yield* hostState(cli)) !== 'running') {
      return yield* new StandaloneCliSmokeError({
        message: 'status did not report the Host host start started.',
      })
    }
    yield* expectSuccess(cli, ['hive', 'list', '--json'])
    const service = yield* runCommand(cli, ['host', 'run'])
    if (service.exitCode !== SERVICE_HOST_PROFILE_OWNED_EXIT_CODE) {
      return yield* new StandaloneCliSmokeError({
        message: `openwaggle host run beside a running Host exited with code ${service.exitCode}; expected ${SERVICE_HOST_PROFILE_OWNED_EXIT_CODE}.`,
      })
    }
    yield* expectSuccess(cli, ['host', 'stop', '--wait', '--json'])
    if ((yield* hostState(cli)) !== 'not-running') {
      return yield* new StandaloneCliSmokeError({ message: 'host stop left the Host running.' })
    }
  }).pipe(Effect.onError(() => stopOnDemandHost(cli)))

/** `host run` in the foreground: it serves, outlives the orphan deadline and stops on SIGTERM. */
const checkForegroundHost = (cli: SmokeCli) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = yield* ChildProcess.make(cli.node, [cli.script, 'host', 'run'], {
        env: cli.env,
        extendEnv: true,
        stdout: 'ignore',
        stderr: 'inherit',
        killSignal: 'SIGTERM',
      })
      yield* awaitRunningHost(cli, host.isRunning)
      yield* Effect.sleep(Duration.millis(SERVICE_HOLD_MS))
      if (!(yield* host.isRunning) || (yield* hostState(cli)) !== 'running') {
        return yield* new StandaloneCliSmokeError({
          message: `openwaggle host run stopped within ${SERVICE_HOLD_MS} ms with no client.`,
        })
      }
      yield* host.kill({ killSignal: 'SIGTERM' })
      const exitCode = yield* host.exitCode.pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(STOP_DEADLINE_MS),
          orElse: () =>
            Effect.fail(
              new StandaloneCliSmokeError({
                message: `openwaggle host run did not stop within ${STOP_DEADLINE_MS} ms of SIGTERM.`,
              }),
            ),
        }),
      )
      if (Number(exitCode) !== 0) {
        return yield* new StandaloneCliSmokeError({
          message: `openwaggle host run exited with code ${exitCode} after SIGTERM; expected 0.`,
        })
      }
    }),
  )

/** Runs the smoke with `node`; resolves with the version it reported, or fails with why. */
export const runStandaloneCliSmoke = (node: string, outDirectory = 'out/main') =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const script = path.resolve(outDirectory, CLI_BOOT_FILE_NAME)
      if (!(yield* fileSystem.exists(script))) {
        return yield* new StandaloneCliSmokeError({
          message: `${script} does not exist; run \`bunx electron-vite build\` first.`,
        })
      }
      const cli: SmokeCli = {
        node,
        script,
        env: standaloneCliEnvironment({
          userDataRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-cli-smoke-' }),
          temporaryRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-cli-tmp-' }),
        }),
      }
      const version = (yield* expectSuccess(cli, ['--version'])).trim()
      if ((yield* hostState(cli)) !== 'not-running') {
        return yield* new StandaloneCliSmokeError({
          message: 'A new profile reported a running Host.',
        })
      }
      yield* checkHostOnDemand(cli)
      yield* checkForegroundHost(cli)
      return { version }
    }),
  )

async function main() {
  const [node, ...extra] = process.argv.slice(FIRST_USER_ARGUMENT_INDEX)
  if (node === undefined || extra.length > 0) {
    throw new Error('Usage: bun scripts/standalone-cli-smoke.ts <node executable>')
  }
  const { version } = await Effect.runPromise(
    runStandaloneCliSmoke(node).pipe(Effect.provide(PlatformServicesLive)),
  )
  console.log(
    `openwaggle ${version} on ${node}: --version, status, host start, hive list and host stop answered, host run beside that Host failed for a retry, and host run served past its orphan deadline and stopped with code 0 on SIGTERM.`,
  )
}

runWhenInvokedDirectly(import.meta.url, main)
