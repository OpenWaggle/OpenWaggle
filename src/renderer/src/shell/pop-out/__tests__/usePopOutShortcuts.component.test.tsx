import { MessageId, SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_SHORTCUT_RULES, type ShortcutRules } from '@shared/types/shortcuts'
import { act, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { installPopOutStoreGuard } from '@/features/session-pop-out/lib'
import { usePreferencesStore } from '@/features/settings/state'
import { Button } from '@/shared/ui/Button'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePopOutShortcuts } from '../usePopOutShortcuts'

const mocks = vi.hoisted(() => ({
  closeSessionPopOut: vi.fn(async (_request: { sessionId: string }) => ({ sessionId: null })),
  setBrowserPreviewShortcutBindings: vi.fn(async () => undefined),
  onBrowserPreviewKeyEvent: vi.fn(() => () => {}),
  copyToClipboard: vi.fn(async (_text: string) => undefined),
  returnSessionPopOut: vi.fn(async (_request: object) => ({ sessionId: null })),
  openInMainWindow: vi.fn(async (_request: object) => undefined),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const SESSION = SessionId('22222222-2222-4222-8222-222222222222')

function sessionDetail() {
  const detail: SessionDetail = {
    id: SESSION,
    title: 'Popped out',
    projectPath: '/repo',
    messages: [
      {
        id: MessageId('user-1'),
        role: 'user',
        parts: [{ type: 'text', text: 'Change the files' }],
        createdAt: 1,
      },
    ],
    createdAt: 1,
    updatedAt: 2,
  }
  return detail
}

/** The pop-out's keyboard over its store guard, with a request waiting in its ribbon. */
function Probe() {
  useLayoutEffect(() => installPopOutStoreGuard(SESSION), [])
  usePopOutShortcuts(SESSION)
  return (
    <div data-request-ribbon="true">
      <Button type="button">Allow once</Button>
    </div>
  )
}

function press(key: string, modifiers: { shift?: boolean; alt?: boolean } = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    code: `Key${key.toUpperCase()}`,
    ctrlKey: true,
    shiftKey: modifiers.shift ?? false,
    altKey: modifiers.alt ?? false,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

function useRules(rules: ShortcutRules) {
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, shortcutRules: rules },
  })
}

describe('a Session pop-out’s shortcuts (docs/specs/session-pop-out.md, decision 16)', () => {
  const close = vi.spyOn(window, 'close')
  beforeEach(() => {
    vi.clearAllMocks()
    useRules(DEFAULT_SHORTCUT_RULES)
    useChatStore.setState({ activeSessionId: SESSION, draftSession: null })
    useChatStore.getState().upsertSession(sessionDetail())
  })
  afterEach(() => {
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS })
  })

  it('closes the pop-out through the controller on Mod+W, never with window.close()', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    const event = press('w')
    expect(event.defaultPrevented).toBe(true)
    expect(mocks.closeSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION })
    expect(close).not.toHaveBeenCalled()
  })

  it('closes on the key the user gave rightPanel.close, and leaves Mod+W alone then', async () => {
    useRules([
      ...DEFAULT_SHORTCUT_RULES.filter((rule) => rule.command !== 'rightPanel.close'),
      { command: 'rightPanel.close', shortcut: { key: 'Q', mod: true, shift: true } },
    ])
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    expect(press('w').defaultPrevented).toBe(false)
    expect(mocks.closeSessionPopOut).not.toHaveBeenCalled()
    press('q', { shift: true })
    expect(mocks.closeSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION })
  })

  it('returns the Session on the key bound to session.popOut', async () => {
    useRules([
      ...DEFAULT_SHORTCUT_RULES,
      { command: 'session.popOut', shortcut: { key: 'P', mod: true, alt: true } },
    ])
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}?branch=b1`)
    press('p', { alt: true })
    await waitFor(() =>
      expect(mocks.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
        sessionId: SESSION,
        search: '?branch=b1',
      }),
    )
  })

  it('opens a new session or Chat in the main window', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    press('n')
    press('n', { alt: true })
    expect(mocks.openInMainWindow.mock.calls).toEqual([
      [{ kind: 'new-session', projectPath: '/repo' }],
      [{ kind: 'new-session', projectPath: null }],
    ])
    expect(useChatStore.getState().activeSessionId).toBe(SESSION)
  })

  it('goes to a pending request, and copies the Session link', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    press('a', { shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Allow once' }))
    press('l', { alt: true })
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(`openwaggle://sessions/${SESSION}`)
  })

  it('leaves the terminal, diff, sidebar, palette and panel keys to the focused field', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    for (const [key, modifiers] of [
      ['d', {}],
      ['j', {}],
      ['b', {}],
      ['k', {}],
      ['p', {}],
      ['b', { alt: true }],
      ['y', { shift: true }],
    ] as const) {
      expect(press(key, modifiers).defaultPrevented).toBe(false)
    }
  })

  it('registers no Browser preview bindings and listens for no preview keys', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    expect(mocks.setBrowserPreviewShortcutBindings).not.toHaveBeenCalled()
    expect(mocks.onBrowserPreviewKeyEvent).not.toHaveBeenCalled()
  })
})
