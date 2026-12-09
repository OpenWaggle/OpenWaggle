import fs from 'node:fs/promises'
import { once } from 'node:events'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { sessionHostFailureHealsByWaiting } from '@shared/domain/session-host-unreachable'
import { decodeScheduledTasksRequest } from '@shared/schemas/scheduled-task'
import { SCHEDULED_TASKS_CONTRACT_VERSION } from '@shared/types/scheduled-task'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../../session-host/local-session-paths'
import { ensureLocalUserCredential } from '../../session-host/local-user-credential'
import {
  configureGuiSessionCommandClient,
  dispatchConfiguredGuiSessionCommand,
  invokeConfiguredHostUiRaw,
} from '../gui-session-command-router'

const CHANNEL = 'scheduled-tasks:execute'

/** What the renderer reads: Electron's text for a rejected invoke, `String(error)` after it. */
function rendererText(error: unknown, channel: string = CHANNEL) {
  return `Error invoking remote method '${channel}': ${String(error)}`
}

function listScheduledTasks() {
  return {
    caller: { callerId: 'gui:local-user' as const },
    payload: {
      contract: 'scheduled-tasks-v1' as const,
      request: decodeScheduledTasksRequest({
        contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
        requestId: 'list',
        command: { operation: 'list' },
      }),
    },
  }
}

async function failureOf(ensure: () => Promise<unknown>) {
  const command = dispatchConfiguredGuiSessionCommand(listScheduledTasks(), { ensure })
  if (!command) throw new Error('Expected the configured GUI Session client.')
  return Effect.runPromise(Effect.flip(command))
}

/*
 * QA round 6 (F4): with the Host killed or frozen, every `scheduled-tasks:execute` failure reached
 * the window as a plain "Error: connect ECONNREFUSED <socket path>" or "Error: Timed out waiting
 * for the Local Session Host.", so the renderer could not tell an unreachable Host from a lasting
 * refusal and its poll stopped after one failure.
 */
describe.skipIf(process.platform === 'win32')('a window command to an unreachable Host', () => {
  let root = ''
  const servers: net.Server[] = []
  const sockets: net.Socket[] = []

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-gui-unreachable-'))
  })

  afterEach(async () => {
    configureGuiSessionCommandClient(null)
    for (const socket of sockets) socket.destroy()
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
    await fs.rm(root, { recursive: true, force: true })
  })

  async function attach(endpoint: string, timeoutMs?: number) {
    const paths = resolveLocalSessionHostPaths({ userDataRoot: root })
    await prepareLocalSessionHostPaths(paths)
    await ensureLocalUserCredential(paths.credentialPath)
    configureGuiSessionCommandClient({
      paths: { ...paths, endpoint },
      clientVersion: 'test',
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    })
  }

  /** A socket file whose listener is gone, as a killed Host leaves it: connecting is refused. */
  async function refusedSocket() {
    const listening = path.join(root, 'host.sock')
    const server = net.createServer()
    server.listen(listening)
    await once(server, 'listening')
    const left = path.join(root, 'left.sock')
    await fs.link(listening, left)
    await new Promise((resolve) => server.close(resolve))
    return left
  }

  /** A Host that accepts the connection and never answers, as a frozen one does. */
  async function silentHost() {
    const endpoint = path.join(root, 'silent.sock')
    const server = net.createServer((socket) => sockets.push(socket))
    servers.push(server)
    server.listen(endpoint)
    await once(server, 'listening')
    return endpoint
  }

  it('names a refused socket as an unreachable Host, in a plain sentence', async () => {
    await attach(await refusedSocket())
    const ensure = vi.fn(async () => undefined)

    const failure = await failureOf(ensure)

    expect(ensure).not.toHaveBeenCalled()
    const text = rendererText(failure)
    expect(text).toBe(
      `Error invoking remote method '${CHANNEL}': LocalSessionHostSocketError: The Session Host could not be reached.`,
    )
    expect(text).not.toContain(root)
    expect(sessionHostFailureHealsByWaiting(text)).toBe(true)
  })

  it('keeps the timeout error name through the user-facing detail', async () => {
    await attach(await silentHost(), 200)

    const failure = await failureOf(async () => undefined)

    const text = rendererText(failure)
    expect(text).toBe(
      `Error invoking remote method '${CHANNEL}': LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host.`,
    )
    expect(sessionHostFailureHealsByWaiting(text)).toBe(true)
  })

  it('names a refused socket the same way on a relayed Host-backed call', async () => {
    await attach(await refusedSocket())
    const channel = 'sessions:update-tree-ui-state'

    const failure = await invokeConfiguredHostUiRaw(channel, [{}]).then(
      () => null,
      (error: unknown) => error,
    )

    expect(rendererText(failure, channel)).toBe(
      `Error invoking remote method '${channel}': LocalSessionHostSocketError: The Session Host could not be reached.`,
    )
  })
})
