// A process of its own: it installs the main process's platform services before any main module
// it loads reads them (ADR 0089), as start-electron-qa.ts and the other launchers run no composition root.
import '../src/main/install-node-platform-services'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import type { LocalSessionHostPaths } from '../src/main/session-host/local-session-paths'

/*
 * The Host's terminal operations import Electron through the Session Host's event runtime, though
 * nothing here calls it. Outside Electron those names are empty, so this process can load them.
 */
interface BunModuleBuilder {
  module(
    specifier: string,
    load: () => { readonly exports: object; readonly loader: 'object' },
  ): void
}
interface BunPluginRuntime {
  plugin(options: { readonly name: string; setup(build: BunModuleBuilder): void }): void
}

function isBunPluginRuntime(value: unknown): value is BunPluginRuntime {
  return typeof value === 'object' && value !== null && 'plugin' in value
}

/** Bun's runtime API; the scripts' types are Node's, so it is read as what this probe uses. */
function bunRuntime() {
  const runtime: unknown = Reflect.get(globalThis, 'Bun')
  if (!isBunPluginRuntime(runtime)) throw new Error('Run this probe with bun.')
  return runtime
}

/** Each Electron export the loaded modules name, as an empty object. */
const ELECTRON_STAND_INS = {
  BrowserWindow: {},
  Menu: {},
  Notification: {},
  WebContentsView: {},
  app: {},
  autoUpdater: {},
  clipboard: {},
  dialog: {},
  ipcMain: {},
  ipcRenderer: {},
  nativeImage: {},
  net: {},
  powerMonitor: {},
  protocol: {},
  safeStorage: {},
  session: {},
  shell: {},
  webContents: {},
  webFrameMain: {},
}
bunRuntime().plugin({
  name: 'electron outside Electron',
  setup(build) {
    build.module('electron', () => ({
      exports: ELECTRON_STAND_INS,
      loader: 'object',
    }))
  },
})
const { makeConnectionTerminalEventSink } =
  await import('../src/main/adapters/connection-terminal-event-sink')
const { makeNodePtyTerminalService } =
  await import('../src/main/adapters/terminal/node-pty-terminal-service-core')
const { dispatchTerminalMachineOperation, isTerminalMachineChannel } =
  await import('../src/main/application/host-ui-terminal-dispatcher')
const { SessionHostEventHub } = await import('../src/main/application/session-host-event-hub')
const { SessionHostLiveness } = await import('../src/main/application/session-host-liveness')
const { TerminalEventSink } = await import('../src/main/ports/terminal-event-sink')
const { TerminalService } = await import('../src/main/ports/terminal-service')
const { listenLocalSessionServer } = await import('../src/main/session-host/local-session-server')

/**
 * Terminal echo latency probe (ADR 0079): one keystroke, from the desktop app's write in its own
 * process, over the Session Host's socket to a real shell in the Host's terminal service, until
 * its echo arrives back in the app's process as a machine stream event. The app is
 * `benchmark-terminal-echo-client.ts`; this process is the Host, idle and then with its event
 * loop busy as during a streaming Run. The renderer hop inside the app is not part of it.
 *
 * Run: bun scripts/benchmark-terminal-echo-latency.ts
 * Budget (recorded, not gating): p95 at most 30 ms idle and 100 ms during a Run.
 */

const KEYSTROKES = 200
const PERCENT = 100
const P50 = 50
const P95 = 95
/** The Host reads any credential; the probe's client never presents one. */
const CREDENTIAL_LENGTH = 43
const IDLE_GRACE_MS = 600_000
const RUN_TICK_MS = 16
/** A streaming Run's main-thread work: projection and SQLite slices of 8 to 40 ms. */
const RUN_LOAD = { slice: 8, longSlice: 40, longEvery: 15, mediumSlice: 8, mediumEvery: 1 }
/** A heavier Run: SQLite writes of 36 ms and, now and then, 116 ms (plan §3.B). */
const HEAVY_RUN_LOAD = { slice: 8, longSlice: 116, longEvery: 10, mediumSlice: 36, mediumEvery: 3 }

function busyFor(milliseconds: number) {
  const until = performance.now() + milliseconds
  let sink = 0
  while (performance.now() < until) sink += JSON.stringify({ sink }).length
  return sink
}

function sliceAt(load: typeof RUN_LOAD, tick: number) {
  if (tick % load.longEvery === 0) return load.longSlice
  return tick % load.mediumEvery === 0 ? load.mediumSlice : load.slice
}

function simulateRun(load: typeof RUN_LOAD) {
  let tick = 0
  const timer = setInterval(() => {
    tick += 1
    busyFor(sliceAt(load, tick))
  }, RUN_TICK_MS)
  return () => clearInterval(timer)
}

function percentile(values: readonly number[], rank: number) {
  const sorted = values.toSorted((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.ceil((rank / PERCENT) * sorted.length) - 1)
  return sorted[Math.max(0, index)] ?? Number.NaN
}

async function startHost(root: string) {
  const credentialPath = path.join(root, 'credential')
  await fs.writeFile(credentialPath, 'a'.repeat(CREDENTIAL_LENGTH))
  const paths: LocalSessionHostPaths = {
    stateRoot: root,
    legacyDatabasePath: path.join(root, 'legacy.sqlite'),
    databasePath: path.join(root, 'host.sqlite'),
    recoveryDatabasePath: path.join(root, 'recovery.sqlite'),
    credentialPath,
    endpoint: path.join(root, 'host.sock'),
    endpointDirectory: root,
    endpointCapabilityPath: null,
  }
  const services: { current: ReturnType<typeof makeNodePtyTerminalService> | null } = {
    current: null,
  }
  const sink = makeConnectionTerminalEventSink({
    acknowledgeOutput: (ack) => {
      const current = services.current
      if (current === null) return
      void Effect.runPromise(
        current.acknowledgeOutput(
          ack.ownerKey,
          ack.terminalId,
          ack.outputGeneration,
          ack.endOffset,
        ),
      )
    },
  })
  const service = makeNodePtyTerminalService(sink, {
    logsDir: path.join(root, 'terminal-logs'),
    appVersion: '0.0.0-latency',
  })
  services.current = service
  const layer = Layer.mergeAll(
    Layer.succeed(TerminalService, service),
    Layer.succeed(TerminalEventSink, sink),
  )
  const handle = await listenLocalSessionServer(paths.endpoint, {
    hostInstanceId: 'latency-host',
    eventHub: new SessionHostEventHub({ hostInstanceId: 'latency-host' }),
    liveness: new SessionHostLiveness({
      idleGracePeriodMs: IDLE_GRACE_MS,
      requestShutdown: () => undefined,
    }),
    authenticate: async () => ({ callerId: 'gui:local-user' }),
    dispatch: async () => ({}),
    // As `dispatchHostMachineRequest` does for terminal channels: wire values in and out.
    dispatchMachine: async ({ negotiatedRevision, channel, args, connection, signal }) => {
      if (!isTerminalMachineChannel(channel)) throw new Error(`Not a terminal channel: ${channel}`)
      const values = args.map((argument) =>
        argument.kind === 'undefined' ? undefined : argument.value,
      )
      const result: unknown = await Effect.runPromise(
        dispatchTerminalMachineOperation(channel, values, {
          connection,
          negotiatedRevision,
          signal,
        }).pipe(Effect.provide(layer)),
      )
      return {
        contract: 'machine-v1' as const,
        channel,
        result:
          result === undefined
            ? { kind: 'undefined' as const }
            : { kind: 'value' as const, value: toHostUiJsonValue(result) },
      }
    },
  })
  return {
    paths,
    async stop() {
      await Effect.runPromise(service.closeAll())
      await service.dispose()
      await handle.close()
    },
  }
}

interface KeySample {
  readonly answered: number
  readonly echo: number | null
}

function decodeSamples(raw: string) {
  const value: unknown = JSON.parse(raw)
  if (!Array.isArray(value)) throw new Error('The client printed no samples.')
  const samples: KeySample[] = []
  const entries: readonly unknown[] = value
  for (const sample of entries) {
    if (typeof sample !== 'object' || sample === null) continue
    const answered: unknown = 'answered' in sample ? sample.answered : null
    const echo: unknown = 'echo' in sample ? sample.echo : null
    if (typeof answered !== 'number') continue
    samples.push({ answered, echo: typeof echo === 'number' ? echo : null })
  }
  return samples
}

function runClient(paths: LocalSessionHostPaths, terminalId: string) {
  const client = path.join(import.meta.dirname, 'benchmark-terminal-echo-client.ts')
  return new Promise<KeySample[]>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [client, JSON.stringify(paths), terminalId, String(KEYSTROKES)],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('exit', () => {
      const line = output.split('\n').find((candidate) => candidate.startsWith('RESULT '))
      if (line === undefined) reject(new Error(`The client printed no result: ${output}`))
      else resolve(decodeSamples(line.slice('RESULT '.length)))
    })
  })
}

function report(label: string, samples: readonly KeySample[]) {
  const echoes = samples.flatMap((sample) => (sample.echo === null ? [] : [sample.echo]))
  const answers = samples.map((sample) => sample.answered)
  const lost = samples.length - echoes.length
  const row = (values: readonly number[]) =>
    `p50 ${percentile(values, P50).toFixed(1)}ms, p95 ${percentile(values, P95).toFixed(1)}ms`
  process.stdout.write(
    `${label}: echo ${row(echoes)}; write answered ${row(answers)}${lost > 0 ? `; ${String(lost)} echoes lost` : ''}\n`,
  )
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-terminal-latency-'))
  const host = await startHost(root)
  try {
    report('idle Host', await runClient(host.paths, 'idle'))
    const stopRun = simulateRun(RUN_LOAD)
    try {
      report('Host during a Run (8 to 40 ms slices)', await runClient(host.paths, 'run'))
    } finally {
      stopRun()
    }
    const stopHeavyRun = simulateRun(HEAVY_RUN_LOAD)
    try {
      report('Host during a heavy Run (36 and 116 ms slices)', await runClient(host.paths, 'heavy'))
    } finally {
      stopHeavyRun()
    }
  } finally {
    await host.stop()
    await fs.rm(root, { recursive: true, force: true })
  }
}

await main()
process.exit(0)
