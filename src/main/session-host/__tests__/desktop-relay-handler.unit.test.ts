import type {
  DesktopRelayAction,
  DesktopRelayAnswer,
  DesktopRelayRequest,
} from '@shared/schemas/desktop-relay'
import { describe, expect, it, vi } from 'vitest'
import {
  type DesktopRelayAppUi,
  makeDesktopRelayHandler,
  SESSION_LINK_REFUSAL,
  UNKNOWN_ACTION_REFUSAL,
} from '../desktop-relay-handler'

const STREAM = 'relay-stream'
const HOST_INSTANCE = 'host-instance-1'

function appUi() {
  return {
    openExternal: vi.fn(() => Promise.resolve()),
    openDesktopApp: vi.fn(() => Promise.resolve()),
    showNativeNotification: vi.fn(() => null),
    removeDeliveredNativeNotification: vi.fn(),
  } satisfies DesktopRelayAppUi
}

/** Hands `action` to the app's handler, attached to this Host, and returns its answer. */
async function answerTo(
  ui: DesktopRelayAppUi,
  action: DesktopRelayAction | DesktopRelayRequest['action'],
) {
  const answers: DesktopRelayAnswer[] = []
  const handle = makeDesktopRelayHandler({
    ui,
    attachment: () => Promise.resolve({ streamId: STREAM, hostInstanceId: HOST_INSTANCE }),
    answer: (answer) => {
      answers.push(answer)
      return Promise.resolve()
    },
  })
  await handle(STREAM, { requestId: 'request-1', hostInstanceId: HOST_INSTANCE, action })
  return answers[0]?.outcome
}

// PR #640 review: the app ran any command line and revealed any path its Host sent.
describe('what the desktop app refuses its Session Host', () => {
  it.each([
    [
      'a generic launch, which it no longer knows',
      () => ({ kind: 'launch', command: '/bin/sh', args: ['-c', 'echo hi'] }),
      UNKNOWN_ACTION_REFUSAL,
    ],
    [
      'a known action with a malformed field',
      () => ({ kind: 'open-url', url: 42 }),
      UNKNOWN_ACTION_REFUSAL,
    ],
    // QA of PR #640: no Host reveals a file or opens an editor; the window does both itself.
    [
      'a reveal, which no Host asks for',
      () => ({ kind: 'reveal', path: '/tmp' }),
      UNKNOWN_ACTION_REFUSAL,
    ],
    [
      'an editor start, which no Host asks for',
      () => ({ kind: 'open-in-editor', editor: 'vscode', path: '/tmp/a.txt' }),
      UNKNOWN_ACTION_REFUSAL,
    ],
    [
      'a link that is not a Session link',
      () => ({ kind: 'open-desktop-app', link: 'https://evil.example/' }),
      SESSION_LINK_REFUSAL,
    ],
  ])('refuses %s and does nothing', async (_case, action, message) => {
    const ui = appUi()

    await expect(answerTo(ui, action())).resolves.toEqual({ kind: 'refused', message })

    expect(ui.openExternal).not.toHaveBeenCalled()
    expect(ui.openDesktopApp).not.toHaveBeenCalled()
  })

  it('comes up on the Session a link names, writing the link itself', async () => {
    const ui = appUi()

    await answerTo(ui, { kind: 'open-desktop-app', link: ' OPENWAGGLE://sessions/s-1/' })
    await answerTo(ui, { kind: 'open-desktop-app' })

    expect(ui.openDesktopApp.mock.calls).toEqual([['openwaggle://sessions/s-1'], [null]])
  })
})
