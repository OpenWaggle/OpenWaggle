import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  DesktopRelayAction,
  DesktopRelayAnswer,
  DesktopRelayRequest,
} from '@shared/schemas/desktop-relay'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type DesktopRelayAppUi,
  makeDesktopRelayHandler,
  PATH_REFUSAL,
  SESSION_LINK_REFUSAL,
  UNKNOWN_ACTION_REFUSAL,
  UNKNOWN_EDITOR_REFUSAL,
} from '../desktop-relay-handler'

const STREAM = 'relay-stream'
const HOST_INSTANCE = 'host-instance-1'

let workRoot = ''
let file = ''
beforeAll(async () => {
  workRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-relay-')))
  file = path.join(workRoot, 'a.txt')
  await fs.writeFile(file, 'a')
})
afterAll(() => fs.rm(workRoot, { recursive: true, force: true }))

function appUi() {
  return {
    openExternal: vi.fn(() => Promise.resolve()),
    showItemInFolder: vi.fn(),
    openInExternalEditor: vi.fn(() => Promise.resolve()),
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
      () => ({ kind: 'reveal', path: 42 }),
      UNKNOWN_ACTION_REFUSAL,
    ],
    [
      'an editor it does not know',
      () => ({ kind: 'open-in-editor', editor: '/bin/sh', path: file }),
      UNKNOWN_EDITOR_REFUSAL,
    ],
    [
      'an editor on a relative path',
      () => ({ kind: 'open-in-editor', editor: 'vscode', path: 'a.txt' }),
      PATH_REFUSAL,
    ],
    ['a reveal of a relative path', () => ({ kind: 'reveal', path: 'a.txt' }), PATH_REFUSAL],
    ['a reveal of a path with a NUL', () => ({ kind: 'reveal', path: `${file}\0` }), PATH_REFUSAL],
    [
      'a reveal of a path that is not normalized',
      () => ({ kind: 'reveal', path: [workRoot, 'x', '..', 'a.txt'].join(path.sep) }),
      PATH_REFUSAL,
    ],
    [
      'a reveal of a missing item',
      () => ({ kind: 'reveal', path: path.join(workRoot, 'missing.txt') }),
      PATH_REFUSAL,
    ],
    [
      'a link that is not a Session link',
      () => ({ kind: 'open-desktop-app', link: 'https://evil.example/' }),
      SESSION_LINK_REFUSAL,
    ],
  ])('refuses %s and does nothing', async (_case, action, message) => {
    const ui = appUi()

    await expect(answerTo(ui, action())).resolves.toEqual({ kind: 'refused', message })

    expect(ui.showItemInFolder).not.toHaveBeenCalled()
    expect(ui.openInExternalEditor).not.toHaveBeenCalled()
    expect(ui.openDesktopApp).not.toHaveBeenCalled()
  })

  it('reveals and opens an existing item named by its full path', async () => {
    const ui = appUi()

    await expect(answerTo(ui, { kind: 'reveal', path: file })).resolves.toEqual({ kind: 'done' })
    await expect(
      answerTo(ui, { kind: 'open-in-editor', editor: 'cursor', path: file, line: 7 }),
    ).resolves.toEqual({ kind: 'done' })

    expect(ui.showItemInFolder).toHaveBeenCalledWith(file)
    expect(ui.openInExternalEditor).toHaveBeenCalledWith({
      editor: 'cursor',
      filePath: file,
      line: 7,
    })
  })

  it('comes up on the Session a link names, writing the link itself', async () => {
    const ui = appUi()

    await answerTo(ui, { kind: 'open-desktop-app', link: ' OPENWAGGLE://sessions/s-1/' })
    await answerTo(ui, { kind: 'open-desktop-app' })

    expect(ui.openDesktopApp.mock.calls).toEqual([['openwaggle://sessions/s-1'], [null]])
  })
})
