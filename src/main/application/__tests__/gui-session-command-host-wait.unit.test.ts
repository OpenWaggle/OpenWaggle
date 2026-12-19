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

/** Steering a queued Follow-up into the active Run: it delivers a message too. */
const steer = {
  caller: { callerId: 'gui:local-user' as const },
  payload: {
    contract: 'session-control-v2' as const,
    request: {
      contractVersion: 2 as const,
      requestId: 'steer',
      idempotencyKey: 'steer-key',
      command: {
        operation: 'promote' as const,
        sessionId: 'session-1',
        expectedRunId: 'run-1',
        followUpId: 'follow-up-1',
      },
    },
  },
}

/** An attempt that fails, after its command went out to the Host or before. */
function attempt(failure: unknown, commandWent: boolean) {
  return vi.fn<GuiSessionCommandDependencies['execute']>(async (input) => {
    if (commandWent) input.onCommandWrite?.()
    throw failure
  })
}

async function failureOf(
  dependencies: Partial<GuiSessionCommandDependencies>,
  command: typeof send | typeof steer = send,
) {
  const dispatched = dispatchConfiguredGuiSessionCommand(command, dependencies)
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

  const frozenHost = () =>
    new LocalSessionClientTimeoutError('Timed out waiting for the Local Session Host.')
  const droppedSocket = () => socketFailure('ECONNRESET', 'read')

  /*
   * QA of #663 (Q3) and its review: a send whose connection dropped after its message went out
   * said "a change may or may not have been made" on the generic card with Retry, and one the Host
   * took and never answered read the same as one it never got. A frozen Host never answers the
   * connection, so its message never goes out: that send was not sent.
   */
  it.each([
    ['the Host took the message and never answered', frozenHost, true, 'Unanswered'],
    ['the connection dropped after the message went out', droppedSocket, true, 'Unanswered'],
    ['a frozen Host never answered the connection', frozenHost, false, 'NotSent'],
    ['the connection dropped before the message went out', droppedSocket, false, 'NotSent'],
  ])('says what became of a send when %s', async (_label, failure, commandWent, outcome) => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => Promise.reject(timedOut))
    const execute = attempt(failure(), commandWent)
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failed = await failureOf({ ensure, execute, refreshPaths })

    expect(failed).toMatchObject({
      name: `GuiSessionMessage${outcome}Error`,
      message:
        outcome === 'Unanswered'
          ? SESSION_HOST_SEND_UNANSWERED_MESSAGE
          : SESSION_HOST_SEND_NOT_SENT_MESSAGE,
    })
    // Nothing sends the message again after a timeout: only a dropped socket waits for a Host.
    expect(ensure).toHaveBeenCalledTimes(failure === droppedSocket ? 1 : 0)
    expect(execute).toHaveBeenCalledOnce()
  })

  it('says a send may not have been sent when its first attempt went out and the retry did not', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => undefined)
    const execute = attempt(droppedSocket(), true)
    execute.mockImplementationOnce(attempt(droppedSocket(), true))
    execute.mockImplementationOnce(attempt(frozenHost(), false))
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failed = await failureOf({ ensure, execute, refreshPaths })

    expect(failed).toMatchObject({ name: 'GuiSessionMessageUnansweredError' })
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('says a steer may not have been delivered when the connection dropped after it went out', async () => {
    configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
    const ensure = vi.fn(async () => Promise.reject(timedOut))
    const execute = attempt(droppedSocket(), true)
    const refreshPaths = vi.fn(async (candidate: LocalSessionHostPaths) => candidate)

    const failed = await failureOf({ ensure, execute, refreshPaths }, steer)

    expect(failed).toMatchObject({ name: 'GuiSessionMessageUnansweredError' })
  })
})
