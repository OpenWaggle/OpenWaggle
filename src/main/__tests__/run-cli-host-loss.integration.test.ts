import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import type { SessionLifecycleResponse } from '@shared/types/session-lifecycle'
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
  async function startHost(launch: () => Promise<LocalSessionCommandResult>) {
    const credential = await ensureLocalUserCredential(paths.credentialPath)
    runtime = await startLocalSessionHost({
      endpoint: paths.endpoint,
      databasePath: paths.databasePath,
      idleGracePeriodMs: 60_000,
      authenticate: createLocalSessionAuthenticator({ localUserCredential: credential }),
      dispatch: ({ payload }) => (payload.contract === 'session-lifecycle-v2' ? launch() : never()),
    })
    return hostProcess(processEndpoint, paths.endpoint)
  }

  function cli(stderr: string[]) {
    const dependencies: RunCliDependencies = {
      createClientInput: async () => ({
        paths: { ...paths, endpoint: processEndpoint },
        clientKind: 'cli',
        clientVersion: 'test',
      }),
      resolveMessageInput: async (_command, arguments_) => ({ arguments: arguments_ }),
      execute: executeLocalSessionCommand,
      watch: watchLocalSessionEvents,
      writeStdout: async () => undefined,
      writeStderr: (text) => {
        stderr.push(text)
      },
      stdoutIsTerminal: false,
      interactive: false,
      ask: never,
      onInterrupt: () => () => undefined,
    }
    return dependencies
  }

  async function started(stderr: string[]) {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      if (stderr.join('').includes('started Session')) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('The Run did not start.')
  }

  it('exits 8 when the Host exits while the Run streams', async () => {
    const host = await startHost(async () => launched())
    const stderr: string[] = []
    const running = runRunCli(['hello'], cli(stderr))
    await started(stderr)
    await host.exit()

    expect(await running).toBe(8)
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
