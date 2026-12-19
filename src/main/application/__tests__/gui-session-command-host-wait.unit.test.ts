import {
  SESSION_HOST_SEND_NOT_SENT_MESSAGE,
  SESSION_HOST_SEND_UNANSWERED_MESSAGE,
} from '@shared/domain/session-host-unreachable'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LocalSessionClientTimeoutError,
  LocalSessionHostUnavailableError,
} from '../../session-host/local-session-client-protocol-error'
import {
  type LocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../../session-host/local-session-paths'
import {
  configureGuiSessionCommandClient,
  dispatchConfiguredGuiSessionCommand,
  type GuiSessionCommandDependencies,
} from '../gui-session-command-router'
import { GUI_HOST_TAKEOVER_TIMEOUT_MS } from '../gui-session-host-wait'

const paths = resolveLocalSessionHostPaths({ userDataRoot: '/profile', platform: 'linux' })
const timedOut = new LocalSessionHostUnavailableError(
  'Timed out waiting for Local Session Host authority.',
)

function socketFailure(code: string, syscall: string) {
  return Object.assign(new Error(`${syscall} ${code} ${paths.endpoint}`), { code, syscall })
}

const send = {
  caller: { callerId: 'gui:local-user' as const },
  payload: {
    contract: 'session-control-v2' as const,
    request: {
      contractVersion: 2 as const,
      requestId: 'send',
      idempotencyKey: 'send-key',
      command: {
        operation: 'message' as const,
        sessionId: 'session-1',
        input: { text: 'hello', attachmentIds: [] },
      },
    },
  },
}

async function failureOf(dependencies: Partial<GuiSessionCommandDependencies>) {
  const dispatched = dispatchConfiguredGuiSessionCommand(send, dependencies)
  if (!dispatched) throw new Error('Expected the configured GUI Session client.')
  return Effect.runPromise(Effect.flip(dispatched))
}

/*
 * QA round 5 of #599: a send to a Host the window could not reach waited out the launcher's
 * 15-minute takeover wait, with the Run starting and no message. A window command waits 30 s.
 */
describe('a window send while the Session Host is unreachable', () => {
  afterEach(() => configureGuiSessionCommandClient(null))

  it('waits 30 s for a Host, then says the message was not sent', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => Promise.reject(timedOut))
    const execute = vi.fn(async () => Promise.reject(socketFailure('ECONNREFUSED', 'connect')))
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failure = await failureOf({ ensure, execute, refreshPaths })

    expect(ensure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ takeoverTimeoutMs: GUI_HOST_TAKEOVER_TIMEOUT_MS }),
    )
    expect(GUI_HOST_TAKEOVER_TIMEOUT_MS).toBe(30_000)
    expect(failure).toMatchObject({
      name: 'GuiSessionMessageNotSentError',
      message: SESSION_HOST_SEND_NOT_SENT_MESSAGE,
    })
    expect(execute).toHaveBeenCalledOnce()
  })

  it('says the message was not sent when the endpoint could not even be read', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => Promise.reject(timedOut))
    const execute = vi.fn()
    const refreshPaths = vi.fn(async () => Promise.reject(socketFailure('ENOENT', 'connect')))

    const failure = await failureOf({ ensure, execute, refreshPaths })

    expect(failure).toMatchObject({ name: 'GuiSessionMessageNotSentError' })
    expect(execute).not.toHaveBeenCalled()
  })

  it('says a change may have been made when the send failed after it reached the Host', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => Promise.reject(timedOut))
    const execute = vi.fn(async () => Promise.reject(socketFailure('ECONNRESET', 'read')))
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failure = await failureOf({ ensure, execute, refreshPaths })

    expect(failure).toMatchObject({ name: 'LocalSessionHostSocketError' })
    expect(failure.message).toContain('may or may not have been made')
  })

  /*
   * QA of #663 (Q3): a frozen Host takes the connection and never answers. The send ended with
   * "LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host.", which the chat
   * showed as "Something went wrong" with a Retry that could send the message twice.
   */
  it('says a send the Host never answered may not have been sent', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => undefined)
    const execute = vi.fn(async () =>
      Promise.reject(
        new LocalSessionClientTimeoutError('Timed out waiting for the Local Session Host.'),
      ),
    )
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failure = await failureOf({ ensure, execute, refreshPaths })

    expect(failure).toMatchObject({
      name: 'GuiSessionMessageUnansweredError',
      message: SESSION_HOST_SEND_UNANSWERED_MESSAGE,
    })
    // A timeout is not a refused socket: nothing waits for a Host and sends the message again.
    expect(ensure).not.toHaveBeenCalled()
    expect(execute).toHaveBeenCalledOnce()
  })
})
