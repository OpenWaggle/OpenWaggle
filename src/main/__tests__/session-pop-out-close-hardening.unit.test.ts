import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  popOut,
  readReturned,
  SESSION,
} from './session-pop-out.test-harness'

function draftsWith(input: string) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }],
    editedPending: false,
    previews: [],
  }
  return handover
}

/** The id of the one return that waits, as the main window reads it. */
async function waitingReturnId() {
  const [waiting] = await readReturned()
  return Number(Reflect.get(Object(waiting), 'returnId'))
}

describe('closing the Session pop-out', () => {
  // With no drafts to go back, nobody takes the parked holds; they waited 10 min.
  it('releases the parked holds at once when no drafts go back', async () => {
    const window = await popOut(SESSION)

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledOnce()
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      SESSION,
    )
  })

  it('leaves the parked holds for the window that takes the drafts', async () => {
    const window = await popOut(SESSION, draftsWith('kept'))
    harness.popOutDrafts = draftsWith('kept')

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
  })

  // A destroy that threw left the close set, and the window could not close.
  it('destroys the window on a later close when destroying it failed', async () => {
    const window = await popOut(SESSION)
    harness.shell.destroy.mockImplementationOnce(() => {
      throw new Error('window busy')
    })

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    expect(window.window.isDestroyed()).toBe(false)

    expect(window.requestClose()).toBe(false)
    expect(window.window.isDestroyed()).toBe(true)
    await expect(invoke('session-pop-out:get-state', fromMain())).resolves.toEqual({
      sessionId: null,
    })
  })

  it('closes again later when both handing over and destroying failed', async () => {
    const window = await popOut(SESSION)
    harness.dependencies.parkFollowUpEditHolds.mockImplementationOnce(() => {
      throw new Error('hold store busy')
    })
    harness.shell.destroy.mockImplementationOnce(() => {
      throw new Error('window busy')
    })

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    expect(window.window.isDestroyed()).toBe(false)

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    expect(window.window.isDestroyed()).toBe(true)
    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledTimes(2)
  })

  // The main window filed a return, could not name it filed, and sent its text.
  it('does not give the pop-out a return the main window filed and could not name', async () => {
    harness.popOutDrafts = draftsWith('sent since')
    await popOut(SESSION)
    await invoke('session-pop-out:take-back', fromMain(), { sessionId: SESSION })
    const filedReturnId = await waitingReturnId()

    await invoke('session-pop-out:open', fromMain(), { sessionId: SESSION, filedReturnId })
    const window = harness.fakes.at(-1)
    if (!window) throw new Error('No pop-out opened.')

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toBeNull()
    await expect(readReturned()).resolves.toEqual([])
  })

  it('still gives it a return the main window never filed', async () => {
    harness.popOutDrafts = draftsWith('never taken')
    await popOut(SESSION)
    await invoke('session-pop-out:take-back', fromMain(), { sessionId: SESSION })
    const filedReturnId = (await waitingReturnId()) + 1

    await invoke('session-pop-out:open', fromMain(), { sessionId: SESSION, filedReturnId })
    const window = harness.fakes.at(-1)
    if (!window) throw new Error('No pop-out opened.')

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual(draftsWith('never taken'))
  })
})
