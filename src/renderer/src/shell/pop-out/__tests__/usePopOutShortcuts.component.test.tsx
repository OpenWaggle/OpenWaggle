import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_SHORTCUT_RULES, type ShortcutRules } from '@shared/types/shortcuts'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePopOutShortcuts } from '../usePopOutShortcuts'

const mocks = vi.hoisted(() => ({
  closeSessionPopOut: vi.fn(async (_request: { sessionId: string }) => ({ sessionId: null })),
  setBrowserPreviewShortcutBindings: vi.fn(async () => undefined),
  onBrowserPreviewKeyEvent: vi.fn(() => () => {}),
  copyToClipboard: vi.fn(),
  returnPoppedOutSession: vi.fn(async (_sessionId: string, _search: string) => undefined),
  handOffNewSession: vi.fn((_projectPath: string | null) => true),
  focusPendingRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    closeSessionPopOut: mocks.closeSessionPopOut,
    setBrowserPreviewShortcutBindings: mocks.setBrowserPreviewShortcutBindings,
    onBrowserPreviewKeyEvent: mocks.onBrowserPreviewKeyEvent,
    copyToClipboard: mocks.copyToClipboard,
  },
}))
vi.mock('@/features/session-pop-out/lib', () => ({
  returnPoppedOutSession: mocks.returnPoppedOutSession,
}))
vi.mock('@/features/chat/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/chat/state')>()),
  handOffNewSession: mocks.handOffNewSession,
}))
vi.mock('@/features/chat/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/chat/lib')>()),
  focusPendingRequest: mocks.focusPendingRequest,
}))
vi.mock('@/features/sessions/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/sessions/hooks')>()),
  useSessionProjectPath: () => '/repo',
}))

const SESSION = SessionId('22222222-2222-4222-8222-222222222222')

function Probe() {
  usePopOutShortcuts(SESSION)
  return null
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
    expect(mocks.returnPoppedOutSession).toHaveBeenCalledExactlyOnceWith(SESSION, '?branch=b1')
  })

  it('opens a new session or Chat in the main window', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    press('n')
    expect(mocks.handOffNewSession).toHaveBeenLastCalledWith('/repo')
    press('n', { alt: true })
    expect(mocks.handOffNewSession).toHaveBeenLastCalledWith(null)
  })

  it('goes to a pending request, and copies the Session link', async () => {
    await renderInMemoryRouter(<Probe />, `/sessions/${SESSION}`)
    press('a', { shift: true })
    expect(mocks.focusPendingRequest).toHaveBeenCalledOnce()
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
