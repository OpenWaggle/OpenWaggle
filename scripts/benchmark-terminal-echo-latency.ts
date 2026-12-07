import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import type { MachineStreamData } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { makeConnectionTerminalEventSink } from '../src/main/adapters/connection-terminal-event-sink'
import { makeNodePtyTerminalService } from '../src/main/adapters/terminal/node-pty-terminal-service-core'
import type {
  HostMachineConnection,
  HostMachineStreamOptions,
} from '../src/main/application/host-machine-connection'
import { terminalSurfaceIdOf } from '../src/main/ports/terminal-event-sink'
import { delay } from './benchmark-terminal-lifecycle'

/**
 * Terminal echo latency probe (ADR 0079): one keystroke written to a real shell in the Session
 * Host's terminal service until its echo leaves the Host as a machine stream frame, idle and with
 * the event loop busy as during a streaming Run. The window acknowledges each chunk at once.
 * It measures the Host's share of the round trip; the socket and GUI main hops come on top.
 *
 * Run: bun scripts/benchmark-terminal-echo-latency.ts
 * Budget (recorded, not gating): p95 at most 30 ms idle and 100 ms during a Run.
 */

const OWNER = 'latency-owner'
const TERMINAL_ID = 'term-latency'
const KEYSTROKES = 200
const COLS = 120
const ROWS = 30
const ALPHABET_LETTERS = 26
const SETTLE_MS = 1_500
const BETWEEN_KEYS_MS = 15
const ECHO_TIMEOUT_MS = 2_000
const CLEAR_LINE = '\u0015'
const CLEAR_EVERY = 40
/** A streaming Run's main-thread work: projection and SQLite slices of 8 to 40 ms. */
const RUN_TICK_MS = 16
const RUN_SLICE_MS = 8
const RUN_LONG_SLICE_MS = 40
const RUN_LONG_SLICE_EVERY = 15
const PERCENT = 100
const P50 = 50
const P95 = 95

function busyFor(milliseconds: number) {
  const until = performance.now() + milliseconds
  let sink = 0
  while (performance.now() < until) sink += JSON.stringify({ sink }).length
  return sink
}

function simulateRun() {
  let tick = 0
  const timer = setInterval(() => {
    tick += 1
    busyFor(tick % RUN_LONG_SLICE_EVERY === 0 ? RUN_LONG_SLICE_MS : RUN_SLICE_MS)
  }, RUN_TICK_MS)
  return () => clearInterval(timer)
}

function percentile(values: readonly number[], rank: number) {
  const sorted = values.toSorted((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.ceil((rank / PERCENT) * sorted.length) - 1)
  return sorted[Math.max(0, index)] ?? Number.NaN
}

/** A desktop connection that takes every frame at once and acknowledges output at once. */
function makeInstantConnection(onFrame: (data: MachineStreamData) => void) {
  const connection: HostMachineConnection = {
    connectionId: 'latency-connection',
    openStream: (options: HostMachineStreamOptions = {}) => ({
      streamId: 'latency-stream',
      send: (data) => {
        // The Host serializes each frame before it writes it to the socket.
        JSON.stringify(data)
        onFrame(data)
        if (data.kind === 'terminal-event' && data.event.event.type === 'output') {
          const { outputGeneration, endOffset } = data.event.event
          queueMicrotask(() =>
            options.onAcknowledge?.({
              kind: 'terminal-output',
              ownerKey: data.event.ownerKey,
              terminalId: data.event.terminalId,
              outputGeneration,
              endOffset,
            }),
          )
        }
        return Promise.resolve(true)
      },
      close: () => options.onClose?.(),
    }),
    onClose: () => () => undefined,
  }
  return connection
}

async function measure(
  service: ReturnType<typeof makeNodePtyTerminalService>,
  waiters: { echo: ((data: string) => void) | null },
) {
  const samples: number[] = []
  for (let index = 0; index < KEYSTROKES; index += 1) {
    const key = String.fromCharCode('a'.charCodeAt(0) + (index % ALPHABET_LETTERS))
    const echoed = new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No echo arrived.')), ECHO_TIMEOUT_MS)
      waiters.echo = (data) => {
        if (!data.includes(key)) return
        clearTimeout(timeout)
        waiters.echo = null
        resolve(performance.now())
      }
    })
    const started = performance.now()
    await Effect.runPromise(service.write(OWNER, TERMINAL_ID, key))
    samples.push((await echoed) - started)
    if ((index + 1) % CLEAR_EVERY === 0) {
      await Effect.runPromise(service.write(OWNER, TERMINAL_ID, CLEAR_LINE))
    }
    await delay(BETWEEN_KEYS_MS)
  }
  return samples
}

function report(label: string, samples: readonly number[]) {
  const p50 = percentile(samples, P50)
  const p95 = percentile(samples, P95)
  process.stdout.write(`${label}: p50 ${p50.toFixed(1)}ms, p95 ${p95.toFixed(1)}ms\n`)
}

async function main() {
  const logsDir = path.join(os.tmpdir(), `openwaggle-terminal-latency-${String(Date.now())}`)
  const waiters: { echo: ((data: string) => void) | null } = { echo: null }
  let service: ReturnType<typeof makeNodePtyTerminalService> | null = null
  const sink = makeConnectionTerminalEventSink({
    acknowledgeOutput: (ack) => {
      if (service === null) return
      void Effect.runPromise(
        service.acknowledgeOutput(
          ack.ownerKey,
          ack.terminalId,
          ack.outputGeneration,
          ack.endOffset,
        ),
      )
    },
  })
  service = makeNodePtyTerminalService(sink, { logsDir, appVersion: '0.0.0-latency' })
  const connection = makeInstantConnection((data) => {
    if (data.kind !== 'terminal-event' || data.event.event.type !== 'output') return
    waiters.echo?.(data.event.event.data)
  })
  try {
    await Effect.runPromise(sink.bindConnection(connection))
    await Effect.runPromise(
      service.attachSurface(
        `${OWNER}::${TERMINAL_ID}`,
        terminalSurfaceIdOf(connection.connectionId, '1.0'),
      ),
    )
    await Effect.runPromise(
      service.open({
        ownerKey: OWNER,
        terminalId: TERMINAL_ID,
        cwd: process.cwd(),
        cols: COLS,
        rows: ROWS,
      }),
    )
    await delay(SETTLE_MS)
    await Effect.runPromise(service.sendInputNow(OWNER, TERMINAL_ID))
    await delay(SETTLE_MS)
    report('echo idle', await measure(service, waiters))
    const stopRun = simulateRun()
    try {
      report('echo during a Run', await measure(service, waiters))
    } finally {
      stopRun()
    }
  } finally {
    await Effect.runPromise(service.closeAll())
    await rm(logsDir, { recursive: true, force: true })
  }
}

await main()
