// A process of its own: it installs the main process's platform services before any main module
// it loads reads them (ADR 0083), as start-electron-qa.ts and the other launchers run no composition root.
import '../src/main/install-node-platform-services'
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { isMachineStreamEvent } from '@shared/schemas/local-session-machine'
import type { LocalSessionHostPaths } from '../src/main/session-host/local-session-paths'
import { GuiMachineConnection } from '../src/main/session-host/gui-machine-connection'
import { openLocalSessionConnection } from '../src/main/session-host/local-session-client-connection'

/**
 * The desktop app's side of `benchmark-terminal-echo-latency.ts`, in its own process as GUI main
 * is: it writes one key over the machine connection and times until the echo's output event
 * arrives back on its socket. It acknowledges each chunk at once, as a renderer that keeps up.
 *
 * Arguments: the Host paths as JSON, the terminal id, the number of keys.
 * Prints one line, `RESULT <json>`: per key the time to the answer and to the echo, in ms.
 */

/** `argv` holds the runtime and this script before the arguments. */
const SCRIPT_ARGUMENTS_START = 2
const [pathsArgument = '', terminalId = 'latency', keysArgument = '200'] =
  process.argv.slice(SCRIPT_ARGUMENTS_START)
const OWNER = 'latency-owner'
const SETTLE_MS = 1_500
const BETWEEN_KEYS_MS = 15
const ECHO_TIMEOUT_MS = 2_000
const CLEAR_LINE = '\u0015'
const CLEAR_EVERY = 40
const ALPHABET_LETTERS = 26
const COLS = 120
const ROWS = 30

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

function decodePaths(raw: string) {
  const value: unknown = JSON.parse(raw)
  if (typeof value !== 'object' || value === null || !('endpoint' in value)) {
    throw new Error('The first argument must be the Session Host paths as JSON.')
  }
  const paths: LocalSessionHostPaths = Object.assign(
    {
      stateRoot: '',
      legacyDatabasePath: '',
      databasePath: '',
      recoveryDatabasePath: '',
      credentialPath: '',
      endpoint: '',
      endpointDirectory: '',
      endpointCapabilityPath: null,
    },
    value,
  )
  return paths
}

const arrivals: { readonly at: number; readonly data: string }[] = []
const machine = new GuiMachineConnection(
  { paths: decodePaths(pathsArgument), clientVersion: 'latency-probe' },
  {
    onStream: (kind, streamId, event) => {
      if (kind !== 'terminal-event' || !isMachineStreamEvent('terminal-event', event)) return
      if (event.event.type !== 'output') return
      arrivals.push({ at: performance.now(), data: event.event.data })
      machine.acknowledge(streamId, {
        kind: 'terminal-output',
        ownerKey: event.ownerKey,
        terminalId: event.terminalId,
        outputGeneration: event.event.outputGeneration,
        endOffset: event.event.endOffset,
      })
    },
    onConnected: () => undefined,
  },
  { open: openLocalSessionConnection, refreshPaths: async (current) => current, wait: delay },
)

async function echoAfter(mark: number, key: string) {
  const deadline = Date.now() + ECHO_TIMEOUT_MS
  while (Date.now() < deadline) {
    const hit = arrivals.slice(mark).find((arrival) => arrival.data.includes(key))
    if (hit) return hit.at
    await delay(1)
  }
  return null
}

async function typeKey(lane: string, index: number) {
  const key = String.fromCharCode('a'.charCodeAt(0) + (index % ALPHABET_LETTERS))
  const mark = arrivals.length
  const sent = performance.now()
  await machine.request('terminal:write', lane, [OWNER, terminalId, key])
  const answered = performance.now() - sent
  const echoed = await echoAfter(mark, key)
  if ((index + 1) % CLEAR_EVERY === 0) {
    await machine.request('terminal:write', lane, [OWNER, terminalId, CLEAR_LINE])
  }
  await delay(BETWEEN_KEYS_MS)
  return { answered, echo: echoed === null ? null : echoed - sent }
}

async function main() {
  const lane = `terminal:${OWNER}:${terminalId}`
  await machine.request('terminal:open', lane, [
    { ownerKey: OWNER, terminalId, cwd: os.tmpdir(), cols: COLS, rows: ROWS },
    '1.0',
  ])
  await delay(SETTLE_MS)
  await machine.request('terminal:send-input-now', lane, [OWNER, terminalId])
  await delay(SETTLE_MS)
  const samples: Awaited<ReturnType<typeof typeKey>>[] = []
  for (let index = 0; index < Number(keysArgument); index += 1) {
    samples.push(await typeKey(lane, index))
  }
  process.stdout.write(`RESULT ${JSON.stringify(samples)}\n`)
  machine.close()
}

await main()
process.exit(0)
