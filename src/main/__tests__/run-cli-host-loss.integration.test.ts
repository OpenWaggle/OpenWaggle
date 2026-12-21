import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import type { SessionLifecycleResponse } from '@shared/types/session-lifecycle'
import type { SessionQueryResponse } from '@shared/types/session-query'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type RunCliDependencies, runRunCli } from '../run-cli'
import { createLocalSessionAuthenticator } from '../session-host/local-session-authenticator'
import {
  executeLocalSessionCommand,
  watchLocalSessionEvents,
} from '../session-host/local-session-client'
import {
  type LocalSessionHostRuntime,
  startLocalSessionHost,
} from '../session-host/local-session-host-runtime'
import {
  type LocalSessionHostPaths,
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../session-host/local-session-paths'
import { ensureLocalUserCredential } from '../session-host/local-user-credential'

/**
 * The Session Host process as the CLI sees it, in front of a real Host runtime: `exit()` closes
 * every connection and the endpoint, as a Host process that exits does. `stopListening()` removes
 * the endpoint but leaves the connections open and silent, as when the Host's end of a connection
 * outlives it.
 */
async function hostProcess(endpoint: string, runtimeEndpoint: string) {
  const sockets = new Set<net.Socket>()
  let forwarding = true
  const server = net.createServer((client) => {
    const upstream = net.connect(runtimeEndpoint)
    sockets.add(client)
    sockets.add(upstream)
    client.on('data', (chunk) => {
      if (forwarding) upstream.write(chunk)
    })
    upstream.on('data', (chunk) => {
      if (forwarding) client.write(chunk)
    })
    const end = () => {
      client.destroy()
      upstream.destroy()
    }
    client.on('close', end)
    upstream.on('close', end)
    client.on('error', () => undefined)
    upstream.on('error', () => undefined)
  })
  await new Promise<void>((resolve) => server.listen(endpoint, resolve))
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()))
  return {
    exit: async () => {
      for (const socket of sockets) socket.destroy()
      await close()
    },
    stopListening: async () => {
      forwarding = false
      await close()
    },
    release: () => {
      for (const socket of sockets) socket.destroy()
    },
    /** Closes the open connections and keeps listening, as a Host that drops a reader does. */
    dropConnections: () => {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
    },
  }
}

function launched() {
  const response: SessionLifecycleResponse = {
    contractVersion: 2,
    requestId: 'launch',
    idempotencyKey: 'launch-key',
    replayed: false,
    outcome: {
      operation: 'launch',
      effect: 'launched-root',
      sessionId: 'session-1',
      runId: 'run-1',
      workspaceId: 'workspace-1',
    },
  }
  const result: LocalSessionCommandResult = { contract: 'session-lifecycle-v2', response }
  return result
}

const never = () => new Promise<never>(() => undefined)

function activeRun() {
  const response: SessionQueryResponse = {
    contractVersion: 2,
    requestId: 'turns',
    outcome: {
      operation: 'turns',
      sessionId: 'session-1',
      turns: [{ runId: 'run-1', status: 'active', createdAt: 1, updatedAt: 1, nodeCount: 1 }],
    },
  }
  const result: LocalSessionCommandResult = { contract: 'session-query-v2', response }
  return result
}

function isQuery(payload: unknown) {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'contract' in payload &&
    payload.contract === 'session-query-v2'
  )
}

function textDelta(delta: string) {
  const payload: SessionHostEventPayload = {
    kind: 'session-transport',
    sessionId: 'session-1',
    event: {
      type: 'message_update',
      timestamp: 1,
      messageId: 'm-1',
      role: 'assistant',
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
    },
  }
  return payload
}

function isLaunch(payload: unknown) {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'contract' in payload &&
    payload.contract === 'session-lifecycle-v2'
  )
}

describe('openwaggle run when its Session Host goes away', () => {
  let root = ''
  let runtime: LocalSessionHostRuntime | null = null
  let paths: LocalSessionHostPaths
  let processEndpoint = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-run-host-loss-'))
    paths = resolveLocalSessionHostPaths({
      userDataRoot: root,
      temporaryRoot: '/tmp',
      platform: 'darwin',
    })
    await prepareLocalSessionHostPaths(paths)
    processEndpoint = path.join(root, 'host-process.sock')
  })

  afterEach(async () => {
    await runtime?.stop()
    runtime = null
    await fs.rm(root, { recursive: true, force: true })
  })

  /** A Host runtime that answers a launch with `launch` and leaves every other command waiting. */
  async function startHost(
    launch: () => Promise<LocalSessionCommandResult>,
    options: { readonly answersQueries?: boolean } = {},
  ) {
    const credential = await ensureLocalUserCredential(paths.credentialPath)
    runtime = await startLocalSessionHost({
      endpoint: paths.endpoint,
      databasePath: paths.databasePath,
      idleGracePeriodMs: 60_000,
      authenticate: createLocalSessionAuthenticator({ localUserCredential: credential }),
      dispatch: async ({ payload }) => {
        if (isLaunch(payload)) return launch()
        if (isQuery(payload) && options.answersQueries) return activeRun()
        return never()
      },
    })
    return hostProcess(processEndpoint, paths.endpoint)
  }

  function cli(
    stderr: string[],
    options: { readonly streamCheckIntervalMs?: number } = {},
    stdout: string[] = [],
  ) {
    const dependencies: RunCliDependencies = {
      createClientInput: async () => ({
        paths: { ...paths, endpoint: processEndpoint },
        clientKind: 'cli',
        clientVersion: 'test',
        workingDirectory: process.cwd(),
      }),
      resolveMessageInput: async (_command, arguments_) => ({ arguments: arguments_ }),
      execute: executeLocalSessionCommand,
      watch: watchLocalSessionEvents,
      writeStdout: async (text) => {
        stdout.push(text)
      },
      writeStderr: (text) => {
        stderr.push(text)
      },
      stdoutIsTerminal: false,
      interactive: false,
      ask: never,
      onInterrupt: () => () => undefined,
      ...options,
    }
    return dependencies
  }

  async function waitFor(condition: () => boolean) {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      if (condition()) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('Timed out waiting for the command.')
  }

  const started = (stderr: string[]) => waitFor(() => stderr.join('').includes('started Session'))

  it('exits 8 when the Host exits while the Run streams', async () => {
    const host = await startHost(async () => launched())
    const stderr: string[] = []
    const running = runRunCli(['hello'], cli(stderr))
    await started(stderr)
    await host.exit()

    expect(await running).toBe(8)
  })

  it('exits 8 when the Host stops listening while its connection stays open', async () => {
    const host = await startHost(async () => launched())
    const stderr: string[] = []
    const running = runRunCli(['hello'], cli(stderr, { streamCheckIntervalMs: 50 }))
    await started(stderr)
    await host.stopListening()

    try {
      expect(await running).toBe(8)
      expect(stderr.join('')).toContain('the Session Host exited before the Run finished')
    } finally {
      host.release()
    }
  })

  it('replays what it missed when the Host drops its connection and the Run goes on', async () => {
    const host = await startHost(async () => launched(), { answersQueries: true })
    const stderr: string[] = []
    const stdout: string[] = []
    const running = runRunCli(['hello'], cli(stderr, {}, stdout))
    await started(stderr)
    const hub = runtime?.eventHub
    hub?.publish(textDelta('Step 1.'))
    await waitFor(() => stdout.join('').includes('Step 1.'))
    host.dropConnections()
    // Published while the command has no stream: the Host replays it once the command is back.
    hub?.publish(textDelta(' Step 2.'))
    await waitFor(() => stderr.join('').includes('following the Run again'))
    hub?.publish({
      kind: 'session-state-changed',
      sessionId: 'session-1',
      stateRevision: 2,
      operation: 'run-settled',
      runId: 'run-1',
      terminalStatus: 'completed',
    })

    expect(await running).toBe(0)
    expect(stdout.join('')).toContain(' Step 2.')
  })

  it('exits 8 when the Host exits while the launch is in flight', async () => {
    let launchArrived: () => void = () => undefined
    const arrived = new Promise<void>((resolve) => {
      launchArrived = resolve
    })
    const host = await startHost(() => {
      launchArrived()
      return never()
    })
    const stderr: string[] = []
    const running = runRunCli(['hello'], cli(stderr))
    await arrived
    await host.exit()

    // Reported as `error [host_unavailable]`, not as an internal error with exit 1.
    expect(await running).toBe(8)
  })
})
