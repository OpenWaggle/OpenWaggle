import { describe, expect, it, vi } from 'vitest'
import { GuiSessionHostNotAttachedError } from '../gui-session-host-not-attached-error'
import { openMemoryNoteLink } from '../memory-note-link'

const REQUEST = {
  scope: { kind: 'personal' },
  noteId: 'ext:memory-notebook/handbook:team',
} as const

function opener(answer: { readonly handled: boolean; readonly result?: unknown }) {
  return {
    resolve: vi.fn(() => Promise.resolve(answer)),
    open: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
    saved: vi.fn(),
  }
}

describe('the window opens a note’s link only after the Host and its own check (Q53)', () => {
  it('opens the link the Host allowed, and reports a saved Allow', async () => {
    const shell = opener({
      handled: true,
      result: { kind: 'open', url: 'obsidian://open?vault=Handbook', allowed: true },
    })

    await expect(openMemoryNoteLink(REQUEST, shell)).resolves.toEqual({
      kind: 'opened',
      allowed: true,
    })
    expect(shell.resolve).toHaveBeenCalledWith(REQUEST)
    expect(shell.open).toHaveBeenCalledWith('obsidian://open?vault=Handbook')
    expect(shell.saved).toHaveBeenCalledOnce()
  })

  // Regression (hidden QA): the Allow was announced only when the link opened, so another window
  // missed it when the system could not open the link.
  it('announces a saved Allow before it opens, so a failed open still reaches other windows', async () => {
    const shell = opener({
      handled: true,
      result: { kind: 'open', url: 'obsidian://open?vault=Handbook', allowed: true },
    })
    shell.open.mockRejectedValueOnce(new Error('No application knows how to open URL'))

    await expect(openMemoryNoteLink(REQUEST, shell)).rejects.toThrow()
    expect(shell.saved).toHaveBeenCalledOnce()
  })

  it('opens the normalised link, never the text the Host passed on', async () => {
    const shell = opener({
      handled: true,
      result: { kind: 'open', url: 'OBSIDIAN://open?vault=Handbook' },
    })

    await openMemoryNoteLink(REQUEST, shell)

    expect(shell.open).toHaveBeenCalledWith('obsidian://open?vault=Handbook')
    expect(shell.saved).not.toHaveBeenCalled()
  })

  it('opens nothing while the person has not allowed the scheme', async () => {
    const decision = {
      kind: 'needs-approval',
      extensionId: 'memory-notebook',
      extensionName: 'Memory Notebook',
      scheme: 'obsidian',
      approvalToken: 'token-1',
    }
    const shell = opener({ handled: true, result: decision })

    await expect(openMemoryNoteLink(REQUEST, shell)).resolves.toEqual(decision)
    expect(shell.open).not.toHaveBeenCalled()
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://example.com',
    'openwaggle://sessions/s',
    // Not on the SDK's allow list: the window checks it without the manifest.
    'craft://open?id=1',
    'ms-settings:privacy',
    'https://user:pw@example.com/',
  ])('never opens %s, even when the Host says to', async (url) => {
    const shell = opener({ handled: true, result: { kind: 'open', url } })

    await expect(openMemoryNoteLink(REQUEST, shell)).resolves.toMatchObject({ kind: 'refused' })
    expect(shell.open).not.toHaveBeenCalled()
  })

  it('opens nothing for an answer it cannot read, or without the Host', async () => {
    for (const result of [
      { kind: 'open' },
      { kind: 'open', url: 'obsidian://open?vault=Hand\nbook' },
      { kind: 'open', url: 'https://example.com/a b' },
    ]) {
      const unreadable = opener({ handled: true, result })
      await expect(openMemoryNoteLink(REQUEST, unreadable)).resolves.toMatchObject({
        kind: 'refused',
      })
      expect(unreadable.open).not.toHaveBeenCalled()
    }

    const detached = opener({ handled: false })
    await expect(openMemoryNoteLink(REQUEST, detached)).rejects.toBeInstanceOf(
      GuiSessionHostNotAttachedError,
    )
    expect(detached.open).not.toHaveBeenCalled()
  })

  it('says so in plain words when no app opened the link', async () => {
    const shell = opener({ handled: true, result: { kind: 'open', url: 'zotero://select/1' } })
    shell.open.mockRejectedValueOnce(new Error('No application knows how to open URL'))

    await expect(openMemoryNoteLink(REQUEST, shell)).rejects.toThrow(
      'The note’s link could not be opened. No app on this computer opened it.',
    )
  })
})
