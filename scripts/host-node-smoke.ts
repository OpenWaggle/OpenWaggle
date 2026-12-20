/**
 * Starts the built Session Host Node entry (ADR 0090) on a runtime as every Host launch does,
 * through its boot entry (`out/main/host-boot.js`), with a profile and a compile cache of its own,
 * and checks that it listens, answers a Local Session probe, stops with code 0 on SIGTERM and
 * wrote V8's compile cache, which the boot entry turns on. A second Host gets SIGTERM while it
 * starts, as soon as its boot entry turned the cache on, and must stop with code 0 too.
 *
 *   bun scripts/host-node-smoke.ts <node executable>
 *   bun scripts/host-node-smoke.ts --electron-as-node [<Electron executable>]
 *
 * Run `bunx electron-vite build` first. `--electron-as-node` runs the entry as the desktop app
 * starts its Host: Electron's binary with `ELECTRON_RUN_AS_NODE=1`, the installed `electron`
 * package's unless another is named.
 */
import '../src/main/install-node-platform-services'
import { createRequire } from 'node:module'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { ChildProcess } from 'effect/process'
import { probeLocalSessionHost } from '../src/main/session-host/local-session-client'
import { resolveLocalSessionHostPaths } from '../src/main/session-host/local-session-paths'
import { HOST_BOOT_FILE_NAME } from '../src/main/host-main-file'
import { PlatformServicesLive } from '../src/main/platform/platform-services'
import { runWhenInvokedDirectly } from './support/direct-invocation'

const FIRST_USER_ARGUMENT_INDEX = 2
const ELECTRON_AS_NODE_FLAG = '--electron-as-node'
const LISTEN_DEADLINE_MS = 60_000
const PROBE_INTERVAL_MS = 250
const PROBE_TIMEOUT_MS = 5_000
const STOP_DEADLINE_MS = 30_000
const SMOKE_CLIENT_VERSION = 'host-node-smoke'

export class HostNodeSmokeError extends Data.TaggedError('HostNodeSmokeError')<{
  readonly message: string
}> {}

export interface HostNodeSmokeTarget {
  readonly runtime: string
  readonly electronAsNode: boolean
}

/** The Electron executable the installed `electron` package names. */
function installedElectron() {
  const executable: unknown = createRequire(import.meta.url)('electron')
  if (typeof executable !== 'string') throw new Error('The electron package names no executable.')
  return executable
}

/**
 * Reads `<runtime>` or `--electron-as-node [<runtime>]`; null when the arguments name no runtime.
 */
export function parseHostNodeSmokeArguments(
  argv: readonly string[],
  electronExecutable: () => string = installedElectron,
) {
  const electronAsNode = argv.includes(ELECTRON_AS_NODE_FLAG)
  const rest = argv.filter((argument) => argument !== ELECTRON_AS_NODE_FLAG)
  const [named, ...extra] = rest
  const runtime = named ?? (electronAsNode ? electronExecutable() : undefined)
  if (runtime === undefined || extra.length > 0 || runtime.startsWith('-')) return null
  const target: HostNodeSmokeTarget = { runtime, electronAsNode }
  return target
}

/**
 * The Host's command: the runtime runs the entry with the profile and Host temp directory the
 * probe reads. Electron runs it as Node only with `ELECTRON_RUN_AS_NODE=1`; a Node run leaves an
 * inherited one out, so each target tests the runtime it names.
 */
export function hostNodeSmokeCommand(input: {
  readonly target: HostNodeSmokeTarget
  readonly script: string
  readonly userDataRoot: string
  readonly temporaryRoot: string
  readonly compileCacheRoot: string
}) {
  return {
    command: input.target.runtime,
    args: [input.script],
    env: {
      OPENWAGGLE_USER_DATA_DIR: input.userDataRoot,
      OPENWAGGLE_HOST_TMPDIR: input.temporaryRoot,
      OPENWAGGLE_COMPILE_CACHE_DIR: input.compileCacheRoot,
      OPENWAGGLE_DISABLE_COMPILE_CACHE: undefined,
      NODE_DISABLE_COMPILE_CACHE: undefined,
      ELECTRON_RUN_AS_NODE: input.target.electronAsNode ? '1' : undefined,
    },
  }
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** Probes until the Host answers, failing when it exits first or the deadline passes. */
const awaitProbe = (input: {
  readonly userDataRoot: string
  readonly temporaryRoot: string
  readonly isRunning: Effect.Effect<boolean, unknown>
}) =>
  Effect.gen(function* () {
    const paths = resolveLocalSessionHostPaths({
      userDataRoot: input.userDataRoot,
      temporaryRoot: input.temporaryRoot,
    })
    const deadline = Date.now() + LISTEN_DEADLINE_MS
    let lastFailure = 'no probe ran'
    while (Date.now() < deadline) {
      if (!(yield* input.isRunning)) {
        return yield* new HostNodeSmokeError({
          message: `The Host exited before it answered a probe (last: ${lastFailure}).`,
        })
      }
      const probe = yield* Effect.tryPromise(() =>
        probeLocalSessionHost({
          paths,
          clientVersion: SMOKE_CLIENT_VERSION,
          timeoutMs: PROBE_TIMEOUT_MS,
        }),
      ).pipe(Effect.result)
      if (probe._tag === 'Success') return probe.success
      lastFailure = describe(probe.failure.cause)
      yield* Effect.sleep(Duration.millis(PROBE_INTERVAL_MS))
    }
    return yield* new HostNodeSmokeError({
      message: `The Host did not answer a probe within ${LISTEN_DEADLINE_MS} ms (last: ${lastFailure}).`,
    })
  })

/** Runs the smoke against `target`; resolves with what it checked, or fails with why. */
export const runHostNodeSmoke = (target: HostNodeSmokeTarget, outDirectory = 'out/main') =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const script = path.resolve(outDirectory, HOST_BOOT_FILE_NAME)
      if (!(yield* fileSystem.exists(script))) {
        return yield* new HostNodeSmokeError({
          message: `${script} does not exist; run \`bunx electron-vite build\` first.`,
        })
      }
      const userDataRoot = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-host-smoke-' })
      const temporaryRoot = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-host-tmp-' })
      const compileCacheRoot = yield* fileSystem.makeTempDirectoryScoped({
        prefix: 'ow-host-cache-',
      })
      const launch = hostNodeSmokeCommand({
        target,
        script,
        userDataRoot,
        temporaryRoot,
        compileCacheRoot,
      })
      const host = yield* ChildProcess.make(launch.command, launch.args, {
        env: launch.env,
        extendEnv: true,
        stdout: 'ignore',
        stderr: 'inherit',
        killSignal: 'SIGTERM',
      })
      const negotiation = yield* awaitProbe({
        userDataRoot,
        temporaryRoot,
        isRunning: host.isRunning,
      })
      yield* host.kill({ killSignal: 'SIGTERM' })
      const exitCode = yield* host.exitCode.pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(STOP_DEADLINE_MS),
          orElse: () =>
            Effect.fail(
              new HostNodeSmokeError({
                message: `The Host did not stop within ${STOP_DEADLINE_MS} ms of SIGTERM.`,
              }),
            ),
        }),
      )
      if (exitCode !== 0) {
        return yield* new HostNodeSmokeError({
          message: `The Host exited with code ${exitCode} after SIGTERM; expected 0.`,
        })
      }
      // Node writes the cache as the Host exits normally, so a Host the boot entry started left one.
      const cacheFiles = yield* fileSystem.readDirectory(compileCacheRoot, { recursive: true })
      if (cacheFiles.length === 0) {
        return yield* new HostNodeSmokeError({
          message: `The Host's boot entry wrote no compile cache in ${compileCacheRoot}.`,
        })
      }
      return { revision: negotiation.revision, exitCode, compileCacheFiles: cacheFiles.length }
    }),
  )

/**
 * Starts the Host with an empty compile cache and sends SIGTERM as soon as the boot entry turned
 * the cache on, long before the Host bundle is loaded (ADR 0090): it must stop with code 0, not
 * Node's default action for the signal. Answers how long after the start the signal went.
 */
export const runHostNodeEarlyStop = (target: HostNodeSmokeTarget, outDirectory = 'out/main') =>
  Effect.scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const compileCacheRoot = yield* fileSystem.makeTempDirectoryScoped({
        prefix: 'ow-host-cache-',
      })
      const launch = hostNodeSmokeCommand({
        target,
        script: path.resolve(outDirectory, HOST_BOOT_FILE_NAME),
        userDataRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-host-smoke-' }),
        temporaryRoot: yield* fileSystem.makeTempDirectoryScoped({ prefix: 'ow-host-tmp-' }),
        compileCacheRoot,
      })
      const startedAt = Date.now()
      const host = yield* ChildProcess.make(launch.command, launch.args, {
        env: launch.env,
        extendEnv: true,
        stdout: 'ignore',
        stderr: 'inherit',
        killSignal: 'SIGTERM',
      })
      // The boot entry listens for quit signals before it turns the cache on, which makes its folder.
      while ((yield* fileSystem.readDirectory(compileCacheRoot)).length === 0) {
        if (!(yield* host.isRunning)) {
          return yield* new HostNodeSmokeError({ message: 'The Host exited before it started.' })
        }
        yield* Effect.sleep(Duration.millis(1))
      }
      const signalledAfterMs = Date.now() - startedAt
      yield* host.kill({ killSignal: 'SIGTERM' })
      const exit = yield* host.exitCode.pipe(
        Effect.map((code) => `code ${String(code)}`),
        Effect.catch((error) => Effect.succeed(String(error))),
        Effect.timeoutOrElse({
          duration: Duration.millis(STOP_DEADLINE_MS),
          orElse: () => Effect.succeed(`no exit within ${STOP_DEADLINE_MS} ms`),
        }),
      )
      if (exit !== 'code 0') {
        return yield* new HostNodeSmokeError({
          message: `A Host sent SIGTERM ${signalledAfterMs} ms after its start ended with ${exit}; expected code 0.`,
        })
      }
      return { signalledAfterMs }
    }),
  )

async function main() {
  const target = parseHostNodeSmokeArguments(process.argv.slice(FIRST_USER_ARGUMENT_INDEX))
  if (target === null) {
    throw new Error('Usage: bun scripts/host-node-smoke.ts [--electron-as-node] <runtime>')
  }
  const result = await Effect.runPromise(
    runHostNodeSmoke(target).pipe(Effect.provide(PlatformServicesLive)),
  )
  const earlyStop = await Effect.runPromise(
    runHostNodeEarlyStop(target).pipe(Effect.provide(PlatformServicesLive)),
  )
  const mode = target.electronAsNode ? ' as Node' : ''
  console.log(
    `Host on ${target.runtime}${mode}: answered a revision ${result.revision} probe, stopped with code ${result.exitCode} and left ${result.compileCacheFiles} compile cache entries; one sent SIGTERM ${earlyStop.signalledAfterMs} ms after its start stopped with code 0.`,
  )
}

runWhenInvokedDirectly(import.meta.url, main)
