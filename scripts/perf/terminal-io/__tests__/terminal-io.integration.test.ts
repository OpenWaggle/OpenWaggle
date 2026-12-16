import { Buffer } from 'node:buffer'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { type TerminalEventPayload, terminalKeyOf } from '@shared/types/terminal'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeTerminalHistoryStore } from '../../../../src/main/adapters/terminal/terminal-history-store'
import { makePtyRunner } from '../../../../src/main/adapters/terminal/terminal-pty-runner'
import {
  makeTerminalRuntime,
  type TerminalRecord,
  type TerminalRuntime,
} from '../../../../src/main/adapters/terminal/terminal-runtime'
import { scriptEnv } from '../../../support/env'

/**
 * Terminal I/O hot paths (PR 2a, ADR 0083): a real login shell in a real PTY behind the Host's own
 * terminal runtime (shell lookup, prompt integration files, history store, output and input flow),
 * with an emit that acknowledges each output chunk one event-loop turn later, as a surface does.
 *
 *   bun run perf:terminal-io
 *
 * `OPENWAGGLE_PERF_TERMINAL_IO_BYTES` sets the throughput volume (default 200 MiB of `yes`),
 * `OPENWAGGLE_PERF_TERMINAL_IO_OUT` writes the numbers as JSON to that file.
 */
const env = scriptEnv()
const THROUGHPUT_BYTES = Number(env.OPENWAGGLE_PERF_TERMINAL_IO_BYTES ?? String(200 * 1024 * 1024))
const SPAWN_RUNS = 10
const KEYSTROKE_RUNS = 100
const BYTE_LENGTH_ITERATIONS = 2_000
const MEASUREMENT_TIMEOUT_MS = 600_000
const COLS = 120
const ROWS = 40
const SETTLE_MS = 100
const MS_PER_SECOND = 1_000
const BYTES_PER_MIB = 1024 * 1024
const DONE_MARKER = '__OW_TERMINAL_IO_DONE__'
const MARKER_TAIL_CHARS = 64
const P50 = 0.5
const P95 = 0.95
const KIB = 1024
const BYTE_LENGTH_SAMPLES = [
  ['pty chunk, ascii, 1 KiB', 'y\r\n'.repeat(KIB / 3)],
  ['pty chunk, ascii, 64 KiB', 'y\r\n'.repeat((64 * KIB) / 3)],
  ['pending backlog, ascii, 512 KiB', 'y\r\n'.repeat((512 * KIB) / 3)],
  ['pty chunk, mixed, 64 KiB', 'é─✓ 日本 \x1b[32mok\x1b[0m\r\n'.repeat((64 * KIB) / 32)],
] as const

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? Number.NaN
}

function round(value: number, digits = 3) {
  return Number(value.toFixed(digits))
}

interface OutputWaiter {
  readonly matches: (text: string) => boolean
  readonly resolve: () => void
}

function makeHarness(runtime: () => TerminalRuntime) {
  const waiters = new Set<OutputWaiter>()
  const readyKeys = new Set<string>()
  let tail = ''
  const emit = (payload: TerminalEventPayload) => {
    const { event } = payload
    const key = terminalKeyOf(payload.ownerKey, payload.terminalId)
    if (event.type === 'readiness' && event.readiness.phase === 'ready') readyKeys.add(key)
    if (event.type !== 'output') return 1
    const text = tail + event.data
    tail = text.slice(-MARKER_TAIL_CHARS)
    for (const waiter of [...waiters]) {
      if (!waiter.matches(text)) continue
      waiters.delete(waiter)
      waiter.resolve()
    }
    setImmediate(() => {
      const record = runtime().records.get(key)
      if (record) runtime().acknowledgeOutput(record, event.outputGeneration, event.endOffset)
    })
    return 1
  }
  const untilOutput = (matches: (text: string) => boolean) =>
    new Promise<void>((resolve) => {
      tail = ''
      waiters.add({ matches, resolve })
    })
  return { emit, readyKeys, untilOutput }
}

async function untilReady(readyKeys: ReadonlySet<string>, record: TerminalRecord) {
  while (!readyKeys.has(record.key)) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

function measureByteLength() {
  return BYTE_LENGTH_SAMPLES.map(([label, text]) => {
    const time = (count: (value: string) => number) => {
      let total = 0
      const started = performance.now()
      for (let index = 0; index < BYTE_LENGTH_ITERATIONS; index += 1) total += count(text)
      return {
        microseconds: ((performance.now() - started) * MS_PER_SECOND) / BYTE_LENGTH_ITERATIONS,
        total,
      }
    }
    const buffer = time((value) => Buffer.byteLength(value, 'utf8'))
    const encoder = time(utf8ByteLength)
    expect(encoder.total).toBe(buffer.total)
    return {
      label,
      bufferByteLengthMicroseconds: round(buffer.microseconds),
      utf8ByteLengthMicroseconds: round(encoder.microseconds),
    }
  })
}

// Runs only when asked (`bun run perf:terminal-io` sets the variable): 200 MiB through a PTY is a
// measurement, not a test the integration tier should repeat.
describe.runIf(env.OPENWAGGLE_PERF_TERMINAL_IO === '1' && process.platform !== 'win32')(
  'terminal I/O hot paths',
  () => {
    let home = ''
    let logs = ''

    beforeAll(async () => {
      home = await mkdtemp(path.join(tmpdir(), 'ow-perf-terminal-home-'))
      logs = await mkdtemp(path.join(tmpdir(), 'ow-perf-terminal-logs-'))
      vi.stubEnv('HOME', home)
      vi.stubEnv('SHELL', '/bin/zsh')
      vi.stubEnv('ZDOTDIR', home)
      // An empty startup file keeps zsh from offering its new-user setup.
      await writeFile(path.join(home, '.zshrc'), '')
    })

    afterAll(async () => {
      vi.unstubAllEnvs()
      await Promise.all([home, logs].map((dir) => rm(dir, { recursive: true, force: true })))
    })

    it(
      'measures spawn, output throughput and keystroke round trip',
      async () => {
        let current: TerminalRuntime | null = null
        const runtime = () => {
          if (current === null) throw new Error('runtime not ready')
          return current
        }
        const harness = makeHarness(runtime)
        current = makeTerminalRuntime({
          runner: makePtyRunner({ appVersion: 'perf' }),
          history: makeTerminalHistoryStore(logs),
          emit: harness.emit,
          onLivePidsChanged: () => undefined,
        })
        const open = (terminalId: string) => {
          const record = runtime().makeRecord(
            { ownerKey: 'perf', terminalId, cwd: home, cols: COLS, rows: ROWS },
            home,
          )
          runtime().records.set(record.key, record)
          return record
        }
        const stop = async (record: TerminalRecord) => {
          await runtime().killLive(record)
          await runtime().shutdownDetachedProcesses([record])
          runtime().records.delete(record.key)
        }

        const spawnMs: number[] = []
        for (let run = 0; run < SPAWN_RUNS; run += 1) {
          const record = open(`spawn-${run}`)
          const started = performance.now()
          runtime().spawn(record, COLS, ROWS)
          await untilReady(harness.readyKeys, record)
          spawnMs.push(performance.now() - started)
          await stop(record)
        }

        const record = open('io')
        runtime().spawn(record, COLS, ROWS)
        await untilReady(harness.readyKeys, record)

        const bytesBefore = record.outputBytes
        const done = harness.untilOutput((text) => text.includes(DONE_MARKER))
        const throughputStarted = performance.now()
        runtime().writeInput(
          record,
          `yes | head -c ${THROUGHPUT_BYTES}; printf '%s\\n' __OW_TERMINAL''_IO_DONE__\r`,
        )
        await done
        const throughputSeconds = (performance.now() - throughputStarted) / MS_PER_SECOND
        const throughputBytes = record.outputBytes - bytesBefore
        runtime().flushOutputs()
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))

        const keystrokeMs: number[] = []
        for (let run = 0; run < KEYSTROKE_RUNS; run += 1) {
          const echoed = harness.untilOutput((text) => text.includes('x'))
          const started = performance.now()
          runtime().writeInput(record, 'x')
          await echoed
          keystrokeMs.push(performance.now() - started)
          const erased = harness.untilOutput(() => true)
          runtime().writeInput(record, '\x7f')
          await erased
        }
        await stop(record)
        await runtime().history.flush()

        const result = {
          spawnToReadyMs: {
            p50: round(quantile(spawnMs, P50)),
            p95: round(quantile(spawnMs, P95)),
          },
          throughput: {
            bytes: throughputBytes,
            seconds: round(throughputSeconds),
            mebibytesPerSecond: round(throughputBytes / BYTES_PER_MIB / throughputSeconds),
          },
          keystrokeRoundTripMs: {
            p50: round(quantile(keystrokeMs, P50)),
            p95: round(quantile(keystrokeMs, P95)),
          },
          byteLength: measureByteLength(),
        }
        process.stdout.write(`TERMINAL_IO_RESULT ${JSON.stringify(result)}\n`)
        if (env.OPENWAGGLE_PERF_TERMINAL_IO_OUT) {
          await writeFile(env.OPENWAGGLE_PERF_TERMINAL_IO_OUT, JSON.stringify(result, null, 2))
        }
        expect(throughputBytes).toBeGreaterThan(THROUGHPUT_BYTES)
      },
      MEASUREMENT_TIMEOUT_MS,
    )
  },
)
