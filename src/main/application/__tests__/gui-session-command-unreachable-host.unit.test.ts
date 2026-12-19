import fs from 'node:fs/promises'
import { once } from 'node:events'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  sessionHostFailureHealsByWaiting,
} from '@shared/domain/session-host-unreachable'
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
  type GuiSessionCommandDependencies,
  invokeConfiguredHostUiRaw,
} from '../gui-session-command-router'

const CHANNEL = 'scheduled-tasks:execute'

/** What the renderer reads: Electron's text for a rejected invoke, `String(error)` after it. */
function rendererText(error: unknown, channel: string = CHANNEL) {
  return `Error invoking remote method '${channel}': ${String(error)}`
}

const LIST = { operation: 'list' }

function scheduledTasks(command: unknown) {
  return {
    caller: { callerId: 'gui:local-user' as const },
    payload: {
      contract: 'scheduled-tasks-v1' as const,
      request: decodeScheduledTasksRequest({
        contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
        requestId: 'request',
        command,
      }),
    },
  }
}

async function failureOf(
  ensure: () => Promise<unknown>,
  execute?: GuiSessionCommandDependencies['execute'],
  command: unknown = LIST,
) {
  const dispatched = dispatchConfiguredGuiSessionCommand(scheduledTasks(command), {
    ensure,
    ...(execute ? { execute } : {}),
  })
  if (!dispatched) throw new Error('Expected the configured GUI Session client.')
  return Effect.runPromise(Effect.flip(dispatched))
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

  /**
   * Node's error when the Host's end closes after the request was written: `write EPIPE` under
   * Node, `read ECONNRESET` under Bun. The Host may have run the request.
   */
  async function answerLost() {
    const endpoint = path.join(root, 'drop.sock')
    const server = net.createServer((socket) => {
      socket.pause()
      setTimeout(() => socket.destroy(), 20)
    })
    servers.push(server)
    server.listen(endpoint)
    await once(server, 'listening')
    const client = net.connect(endpoint)
    sockets.push(client)
    await once(client, 'connect')
    client.write(Buffer.alloc(1 << 20))
    const [error] = await once(client, 'error')
    return error
  }

  /*
   * Review of the named unreachable Host (P2b): a reset after the request was written read "The
   * Session Host could not be reached." under a Save button, which says nothing happened. Final
   * review (P3): a read cannot have changed anything, so it keeps the plain sentence.
   */
  it.each([
    ['a read', LIST, 'The Session Host could not be reached.'],
    [
      'a change',
      { operation: 'delete', taskId: 'task-1' },
      'The connection to the Session Host was lost before it answered, so a change may or may not have been made; check before you try again.',
    ],
  ])(
    'when the connection is lost after %s is sent, says so plainly',
    async (_label, command, sentence) => {
      await attach(await refusedSocket())
      const lost = await answerLost()
      expect(lost).toMatchObject({ syscall: expect.stringMatching(/^(?:read|write)$/u) })
      const ensure = vi.fn(async () => undefined)

      const failure = await failureOf(
        ensure,
        async () => {
          throw lost
        },
        command,
      )

      expect(ensure).not.toHaveBeenCalled()
      const text = rendererText(failure)
      expect(text).toBe(
        `Error invoking remote method '${CHANNEL}': LocalSessionHostSocketError: ${sentence}`,
      )
      // A read can simply be read again.
      expect(sessionHostFailureHealsByWaiting(text)).toBe(true)
    },
  )

  it('keeps the timeout error name through the user-facing detail', async () => {
    await attach(await silentHost(), 200)

    const failure = await failureOf(async () => undefined)

    const text = rendererText(failure)
    expect(text).toBe(
      `Error invoking remote method '${CHANNEL}': LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host.`,
    )
    expect(sessionHostFailureHealsByWaiting(text)).toBe(true)
  })

  /*
   * QA of #663 (Q3): a frozen Host takes the connection and never answers it, so a send's message
   * never goes out. Its card said the message may have been sent, and kept a row the Host never got.
   */
  it('says a send to a frozen Host was not sent', async () => {
    await attach(await silentHost(), 200)
    const dispatched = dispatchConfiguredGuiSessionCommand(
      {
        caller: { callerId: 'gui:local-user' },
        payload: {
          contract: 'session-control-v2',
          request: {
            contractVersion: 2,
            requestId: 'send',
            idempotencyKey: 'send-key',
            command: {
              operation: 'message',
              sessionId: 'session-1',
              input: { text: 'hello', attachmentIds: [] },
            },
          },
        },
      },
      { ensure: async () => undefined },
    )
    if (!dispatched) throw new Error('Expected the configured GUI Session client.')

    const failure = await Effect.runPromise(Effect.flip(dispatched))

    expect(rendererText(failure, 'agent:send-message')).toBe(
      `Error invoking remote method 'agent:send-message': GuiSessionMessageNotSentError: ${SESSION_HOST_SEND_NOT_SENT_MESSAGE}`,
    )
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
