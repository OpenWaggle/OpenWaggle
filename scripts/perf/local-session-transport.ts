/**
 * The Local Session transport's hot paths (ADR 0083, PR 2a area A), measured in one Node process
 * against the real server and client modules:
 *
 * - listen: `listenLocalSessionServer` until it accepts connections, then close (Host listen time);
 * - handshake: `openLocalSessionConnection` (connect, hello, negotiation) and close, 1,000 times;
 * - answer: one 13 MB command answer, from the command frame written to the answer decoded;
 * - flood: the process's peak RSS while a desktop app floods 512 KiB machine frames it never reads.
 *
 *   bun scripts/node-script-bundle.ts --run scripts/perf/local-session-transport.ts [--json out.json]
 */
import '../../src/main/install-node-platform-services'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { LOCAL_SESSION_CURRENT_REVISION } from '../../src/shared/types/local-session-protocol'
import { SessionHostEventHub } from '../../src/main/application/session-host-event-hub'
import { SessionHostLiveness } from '../../src/main/application/session-host-liveness'
import {
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from '../../src/main/session-host/local-session-client-connection'
import { encodeLocalSessionFrame } from '../../src/main/session-host/local-session-framing'
import {
  type LocalSessionServerDependencies,
  listenLocalSessionServer,
} from '../../src/main/session-host/local-session-server'

const { values } = parseArgs({
  options: {
    json: { type: 'string' },
    handshakes: { type: 'string' },
    answers: { type: 'string' },
    listens: { type: 'string' },
  },
})

const HANDSHAKES = Number(values.handshakes ?? 1_000)
const ANSWERS = Number(values.answers ?? 20)
const LISTENS = Number(values.listens ?? 50)
const ANSWER_BYTES = 13 * 1024 * 1024
const FLOOD_FRAME_BYTES = 512 * 1024
const FLOOD_BYTES = 256 * 1024 * 1024
const FLOOD_STALL_MS = 1_500
const RSS_SAMPLE_MS = 20
const MEGABYTE = 1_048_576
const DECIMALS = 3
const MEDIAN = 0.5
const P95 = 0.95
const IDLE_GRACE_MS = 600_000
const CREDENTIAL_LENGTH = 43
const ANSWER_TIMEOUT_MS = 60_000
const FLOOD_LANES = 300
const JSON_INDENT = 2

function percentile(samples: readonly number[], fraction: number) {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0
}

function summary(samples: readonly number[]) {
  const total = samples.reduce((sum, sample) => sum + sample, 0)
  return {
    runs: samples.length,
    meanMs: Number((total / samples.length).toFixed(DECIMALS)),
    p50Ms: Number(percentile(samples, MEDIAN).toFixed(DECIMALS)),
    p95Ms: Number(percentile(samples, P95).toFixed(DECIMALS)),
  }
}

function dependencies(answer: () => unknown) {
  const result: LocalSessionServerDependencies = {
    hostInstanceId: 'host-perf',
    eventHub: new SessionHostEventHub({ hostInstanceId: 'host-perf' }),
    liveness: new SessionHostLiveness({
      idleGracePeriodMs: IDLE_GRACE_MS,
      requestShutdown: () => {},
    }),
    authenticate: async () => ({ callerId: 'gui:local-user' }),
    dispatch: async () => answer(),
    dispatchMachine: async ({ channel }) => {
      await new Promise<void>(() => undefined)
      return { contract: 'machine-v1', channel, result: { kind: 'undefined' } }
    },
  }
  return result
}

async function measureListen(root: string) {
  const samples: number[] = []
  for (let index = 0; index < LISTENS; index += 1) {
    const endpoint = path.join(root, `listen-${String(index)}.sock`)
    const started = performance.now()
    const handle = await listenLocalSessionServer(
      endpoint,
      dependencies(() => ({})),
    )
    samples.push(performance.now() - started)
    await handle.close()
  }
  return summary(samples)
}

async function measureHandshakes(root: string) {
  const endpoint = path.join(root, 'handshake.sock')
  const credentialPath = path.join(root, 'local-user.credential')
  await fs.writeFile(credentialPath, 'p'.repeat(CREDENTIAL_LENGTH))
  const handle = await listenLocalSessionServer(
    endpoint,
    dependencies(() => ({})),
  )
  const paths = {
    stateRoot: root,
    legacyDatabasePath: '',
    databasePath: '',
    recoveryDatabasePath: '',
    credentialPath,
    endpoint,
    endpointDirectory: root,
    endpointCapabilityPath: null,
  }
  const samples: number[] = []
  try {
    for (let index = 0; index < HANDSHAKES; index += 1) {
      const started = performance.now()
      const connection = await openLocalSessionConnection({ paths, clientVersion: 'perf' })
      samples.push(performance.now() - started)
      connection.socket.destroy()
    }
    const answerText = 'z'.repeat(ANSWER_BYTES)
    const answers: number[] = []
    await handle.close()
    const answerHandle = await listenLocalSessionServer(
      endpoint,
      dependencies(() => ({ detail: answerText })),
    )
    try {
      const connection = await openLocalSessionConnection({ paths, clientVersion: 'perf' })
      for (let index = 0; index < ANSWERS; index += 1) {
        const started = performance.now()
        await writeLocalSessionFrame(connection.socket, {
          kind: 'command',
          requestId: `answer-${String(index)}`,
          payload: { text: 'detail' },
        })
        await connection.reader.next(ANSWER_TIMEOUT_MS)
        answers.push(performance.now() - started)
      }
      connection.socket.destroy()
    } finally {
      await answerHandle.close()
    }
    return { handshake: summary(samples), answer13Mb: summary(answers) }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

function connectRaw(endpoint: string) {
  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.createConnection(endpoint)
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
  })
}

async function measureFlood(root: string) {
  const endpoint = path.join(root, 'flood.sock')
  const handle = await listenLocalSessionServer(
    endpoint,
    dependencies(() => ({})),
  )
  const baseline = process.memoryUsage().rss
  let peak = baseline
  const sampler = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss)
  }, RSS_SAMPLE_MS)
  const started = performance.now()
  const socket = await connectRaw(endpoint)
  socket.on('error', () => undefined)
  try {
    socket.write(
      encodeLocalSessionFrame({
        protocol: 'openwaggle-local-session',
        supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
        clientKind: 'gui',
        clientVersion: 'perf',
      }),
    )
    await new Promise<void>((resolve) => socket.once('data', () => resolve()))
    socket.pause()
    const text = 'x'.repeat(FLOOD_FRAME_BYTES)
    let written = 0
    const state = { closed: false }
    socket.once('close', () => {
      state.closed = true
    })
    for (let index = 0; written < FLOOD_BYTES && !state.closed; index += 1) {
      const frame = encodeLocalSessionFrame({
        kind: 'machine',
        requestId: `request-${String(index)}`,
        channel: 'test:write',
        laneKey: `lane-${String(index % FLOOD_LANES)}`,
        args: [{ kind: 'value', value: text }],
      })
      written += frame.byteLength
      if (socket.write(frame)) continue
      const drained = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), FLOOD_STALL_MS)
        socket.once('drain', () => {
          clearTimeout(timer)
          resolve(true)
        })
      })
      if (!drained) break
    }
    return {
      writtenMb: Number((written / MEGABYTE).toFixed(1)),
      peakRssMb: Number((peak / MEGABYTE).toFixed(1)),
      rssGrowthMb: Number(((peak - baseline) / MEGABYTE).toFixed(1)),
      heldBackAfterMs: Math.round(performance.now() - started),
    }
  } finally {
    clearInterval(sampler)
    socket.destroy()
    await handle.close()
  }
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-lst-'))
  try {
    const listen = await measureListen(root)
    const { handshake, answer13Mb } = await measureHandshakes(root)
    const flood = await measureFlood(root)
    const result = { node: process.version, listen, handshake, answer13Mb, flood }
    console.log(JSON.stringify(result, null, JSON_INDENT))
    if (values.json) {
      await fs.writeFile(values.json, `${JSON.stringify(result, null, JSON_INDENT)}\n`)
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

await main()
process.exit(0)
