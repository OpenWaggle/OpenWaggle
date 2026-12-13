import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_SHORTCUT_RULES } from '@shared/types/shortcuts'
import { act, renderHook } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import {
  getWorkspaceLifecycleMocks,
  loadUseWorkspaceLifecycle,
  resetWorkspaceLifecycleMocks,
} from './useWorkspaceLifecycle.test-harness'
import { runWorkspaceHotkey } from './workspace-hotkeys.test-harness'

const lifecycleMocks = getWorkspaceLifecycleMocks()
const popOut = vi.hoisted(() => vi.fn(async (_sessionId: string) => undefined))

vi.mock('@/features/session-pop-out', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/session-pop-out')>()),
  usePopOutSession: () => popOut,
}))

/** Pop out has no default key (decision 16); these tests give it one. */
function bindPopOut() {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      shortcutRules: [
        ...DEFAULT_SHORTCUT_RULES,
        { command: 'session.popOut', shortcut: { key: 'P', mod: true, alt: true } },
      ],
    },
  })
}

describe('useWorkspaceLifecycle Session link shortcut', () => {
  let useWorkspaceLifecycle: Awaited<
    ReturnType<typeof loadUseWorkspaceLifecycle>
  >['useWorkspaceLifecycle']

  // The hook's module graph is large and cold the first time: import it once, under a deadline.
  beforeAll(async () => {
    ;({ useWorkspaceLifecycle } = await loadUseWorkspaceLifecycle())
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    resetWorkspaceLifecycleMocks()
    popOut.mockClear()
  })

  it('pops out the Session the route shows on the key bound to Pop out session', () => {
    bindPopOut()
    lifecycleMocks.viewedSessionId = 'session-shown'
    renderHook(() => useWorkspaceLifecycle())

    act(() => runWorkspaceHotkey('Mod+Alt+P'))

    expect(popOut).toHaveBeenCalledExactlyOnceWith('session-shown')
  })

  it('leaves the Pop out key to the focused field on a page that shows no Session', () => {
    bindPopOut()
    lifecycleMocks.viewedSessionId = null
    renderHook(() => useWorkspaceLifecycle())

    act(() => runWorkspaceHotkey('Mod+Alt+P'))

    expect(popOut).not.toHaveBeenCalled()
  })

  it('copies the link of the Session the route shows', () => {
    lifecycleMocks.viewedSessionId = 'session-shown'
    renderHook(() => useWorkspaceLifecycle())

    act(() => runWorkspaceHotkey('Mod+Alt+L'))

    expect(lifecycleMocks.copySessionLink).toHaveBeenCalledWith('session-shown')
  })

  it('leaves the chord to the focused field on a page that shows no Session', () => {
    lifecycleMocks.viewedSessionId = null
    renderHook(() => useWorkspaceLifecycle())
    const press = new KeyboardEvent('keydown', {
      key: 'l',
      code: 'KeyL',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    })

    act(() => {
      window.dispatchEvent(press)
    })

    expect(lifecycleMocks.copySessionLink).not.toHaveBeenCalled()
    expect(press.defaultPrevented).toBe(false)
  })

  it('still copies while a terminal has focus', () => {
    renderHook(() => useWorkspaceLifecycle())
    const pane = document.createElement('div')
    pane.setAttribute('data-terminal-pane', 'term-1')
    const textarea = document.createElement('textarea')
    pane.append(textarea)
    document.body.append(pane)

    act(() => runWorkspaceHotkey('Mod+Alt+L', textarea))

    expect(lifecycleMocks.copySessionLink).toHaveBeenCalledWith('session-1')
    pane.remove()
  })

  it('lets a page in the browser preview keep the chord when no Session is shown', async () => {
    // The harness mocks the IPC bridge, so read it after the harness has loaded.
    const { api } = await import('@/shared/lib/ipc')
    const copyLinkChord = { key: 'L', mod: true, alt: true }
    const registered = () => vi.mocked(api.setBrowserPreviewShortcutBindings).mock.lastCall?.[0]

    lifecycleMocks.viewedSessionId = null
    const { unmount } = renderHook(() => useWorkspaceLifecycle())
    expect(registered()).not.toContainEqual(copyLinkChord)
    unmount()

    lifecycleMocks.viewedSessionId = 'session-1'
    renderHook(() => useWorkspaceLifecycle())
    expect(registered()).toContainEqual(copyLinkChord)
  })
})
