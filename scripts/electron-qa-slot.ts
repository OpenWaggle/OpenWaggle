import net from 'node:net'
import { acquireQaLease, type QaLease, QaSlotBusyError } from './electron-qa-lease'
import { scriptEnv } from './support/env'

export const QA_HOST = '127.0.0.1'
const MAX_TCP_PORT = 65_535

/**
 * The CDP ports hidden QA apps share, each with the DevTools MCP server `.mcp.json` points at it.
 * Port 9222 stays free for visible debugging. The pool is also the cap on hidden apps running at
 * once: each is an Electron app, a Session Host and a dev server, about 650 MB together.
 */
export const QA_SLOTS = [
  { port: 9223, mcpServer: 'electron-devtools' },
  { port: 9224, mcpServer: 'electron-devtools-2' },
  { port: 9225, mcpServer: 'electron-devtools-3' },
] as const

/** The DevTools MCP server that drives the app on a pool port; none for any other port. */
export function qaMcpServerName(port: number) {
  return QA_SLOTS.find((slot) => slot.port === port)?.mcpServer ?? null
}

/**
 * The ports a launcher may take, in order: every pool port, or only the one
 * `OPENWAGGLE_QA_CDP_PORT` names. A port outside the pool has no DevTools MCP server.
 */
export function qaPortCandidates(environment: NodeJS.ProcessEnv = process.env) {
  const configured = scriptEnv(environment).OPENWAGGLE_QA_CDP_PORT
  if (configured === undefined || configured === '') return QA_SLOTS.map((slot) => slot.port)
  const port = Number(configured)
  if (!Number.isInteger(port) || port <= 0 || port > MAX_TCP_PORT) {
    throw new Error(`OPENWAGGLE_QA_CDP_PORT must be a TCP port number; got "${configured}".`)
  }
  return [port]
}

function errorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null
  return typeof error.code === 'string' ? error.code : null
}

/** Throws `QaSlotBusyError` when another process listens on the port. */
export async function assertQaPortAvailable(port: number) {
  await new Promise<void>((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.once('error', (error) => reject(error))
    server.listen({ host: QA_HOST, port, exclusive: true }, () => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }).catch((error: unknown) => {
    if (errorCode(error) === 'EADDRINUSE') {
      throw new QaSlotBusyError(`Electron QA port ${port} is already occupied.`)
    }
    throw error
  })
}

/**
 * Takes the first free port: nothing listens on it and no live launcher holds its lease. A busy
 * port is skipped, so launchers started at the same time each get their own. Throws when every
 * candidate is busy, naming what holds each one.
 */
export async function acquireQaSlot(
  projectPath: string,
  dependencies: {
    readonly candidates: readonly number[]
    readonly assertPortAvailable: (port: number) => Promise<void>
    readonly acquire: (projectPath: string, port: number) => Promise<QaLease>
  } = {
    candidates: qaPortCandidates(),
    assertPortAvailable: assertQaPortAvailable,
    acquire: acquireQaLease,
  },
) {
  const busy: string[] = []
  for (const port of dependencies.candidates) {
    try {
      await dependencies.assertPortAvailable(port)
      return await dependencies.acquire(projectPath, port)
    } catch (error) {
      if (!(error instanceof QaSlotBusyError)) throw error
      busy.push(error.message)
    }
  }
  throw new Error(
    [
      'No hidden Electron QA port is free; Electron was not launched.',
      ...busy.map((reason) => `- ${reason}`),
      'Wait for a run to finish, or stop one with `bun run dev:debug:stop <port>`.',
    ].join('\n'),
  )
}

/** What the launcher prints once the app is ready: where it is, how to drive it and stop it. */
export function qaReadyLines(lease: Pick<QaLease, 'metadata'>, lifetimeMinutes: number | null) {
  const { artifactsPath, port } = lease.metadata
  const mcpServer = qaMcpServerName(port)
  return [
    `ready: http://${QA_HOST}:${port}`,
    mcpServer === null
      ? `mcp server: none for port ${port}; drive it over CDP`
      : `mcp server: ${mcpServer}`,
    `screenshots: ${artifactsPath}`,
    `stop: bun run dev:debug:stop ${port}`,
    lifetimeMinutes === null
      ? 'no time limit: stop it when you are done'
      : `stops itself after ${lifetimeMinutes} minutes (OPENWAGGLE_QA_MAX_MINUTES)`,
  ]
}
