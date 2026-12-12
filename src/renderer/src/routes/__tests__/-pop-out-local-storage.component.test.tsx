import { MessageId, SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { WindowRole } from '@shared/window-role-argument'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDiffScopeStore } from '@/features/diff-panel'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { useTerminalStore } from '@/features/terminal'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { routeTree } from '../../routeTree.gen'

/*
 * A Session pop-out writes only the `localStorage` keys that merge what another window wrote, or
 * that belong to one Session. A store that persists its whole value from the pop-out's copy would
 * undo the main window's changes made since, so any other key fails here. A later feature that adds
 * a persisted store to the chat has to pass this test.
 */
const POPPED_OUT = SessionId('popped-out')

/** What the pop-out may write; each re-reads storage, or keys a single Session. */
const ALLOWED_KEYS = [
  // Merged with what storage holds before each write (`transcript-reading-positions.ts`).
  'openwaggle:transcript-reading-positions:v2',
  // Merged with what storage holds before each write (`composer-history.ts`).
  'openwaggle:prompt-history',
  // Merged with what storage holds before each write (`turn-failure-dismissal-store.ts`).
  'openwaggle:dismissed-turn-failures:v1',
  // The appearance the startup frame paints with; both windows write the same Settings value.
  'openwaggle.last-appearance-preferences.v1',
]
/** One Session's own keys: only the window showing that Session writes them. */
const SESSION_KEY_PREFIXES = [`openwaggle:session-summary:${POPPED_OUT}:`]

function allowed(key: string) {
  return ALLOWED_KEYS.includes(key) || SESSION_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
}

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return {
    windowRole: () => role,
    popOutSessionId: () => role.sessionId,
    isPopOutWindow: () => true,
  }
})

function sessionDetail() {
  const detail: SessionDetail = {
    id: POPPED_OUT,
    title: 'Popped out',
    projectPath: '/repo',
    messages: [
      {
        id: MessageId('user-1'),
        role: 'user',
        parts: [{ type: 'text', text: 'Change the files' }],
        createdAt: 1,
      },
      {
        id: MessageId('assistant-1'),
        role: 'assistant',
        parts: [{ type: 'text', text: 'Done.' }],
        createdAt: 2,
      },
    ],
    createdAt: 1,
    updatedAt: 2,
  }
  return detail
}

const updateSettings = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    updateSettings,
    getSessionPopOutState: async () => ({ sessionId: SessionId('popped-out') }),
    readSessionPopOutDrafts: async () => null,
    syncSessionPopOutDrafts: async () => undefined,
    getSessionDetail: async () => sessionDetail(),
    getSessionWorkspace: async () => null,
    listSessionCatalogPage: async () => ({ sessions: [] }),
    listPinnedSessions: async () => [],
    listSessionsByIds: async () => [],
    listActiveRuns: async () => [],
    getGitStatus: async () => null,
    listGitBranches: async () => ({ currentBranch: 'main', branches: [] }),
    // The assistant's reply changed a file: its turn shows a changed-files card.
    listTurnCheckpoints: async () => [
      {
        turnId: 'turn-1',
        turnIndex: 0,
        createdAt: 2,
        startedAt: 1,
        insertions: 9,
        deletions: 1,
        anchorNodeId: 'assistant-1',
      },
    ],
    listTurnDiffFiles: async () => ({
      'turn-1': [{ path: 'src/a.ts', additions: 9, deletions: 1 }],
    }),
  }),
}))

const written: string[] = []

beforeEach(() => {
  written.length = 0
  localStorage.clear()
  setWindowSize(1200, 800)
  const record = (key: string) => {
    written.push(key)
  }
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function setItem(key: string) {
    record(key)
  })
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function removeItem(key: string) {
    record(key)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  setWindowSize(1024, 768)
})

async function renderPopOut() {
  const queryClient = new QueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [`/sessions/${POPPED_OUT}`] }),
    context: { queryClient },
    scrollRestoration: () => false,
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await waitFor(() =>
    expect(view.container.querySelector('[data-qa="pop-out-shell"]')).not.toBeNull(),
  )
  await waitFor(() => expect(screen.getByText('Change the files')).toBeTruthy())
  return view
}

it('writes no localStorage key outside the allowlist while the pop-out is used', async () => {
  const view = await renderPopOut()

  // The Session Summary's toggle and its panel's menus.
  act(() => {
    useSessionSummaryUIStore.getState().syncPanel(String(POPPED_OUT), {
      available: true,
      autoHidden: false,
      rightSidebarOpen: false,
    })
  })
  const summaryToggle = screen.queryByRole('button', { name: /Session Summary/u })
  if (summaryToggle) fireEvent.click(summaryToggle)
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  // Every menu the pop-out shows: the composer's project, run target, attach, access mode and model
  // menus. jsdom lays nothing out, so the Summary panel itself stays hidden here; Electron QA opens
  // its menus in the app.
  const menus = [...view.container.querySelectorAll('[aria-haspopup], [aria-expanded]')]
  expect(menus.length).toBeGreaterThanOrEqual(5)
  for (const menu of menus) {
    fireEvent.click(menu)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  }

  // The changed-files card expanded, the diff scope picked, the terminal layout changed: each store
  // persists its whole value, so none of them may write from the pop-out.
  const card = await waitFor(() => {
    const toggle = view.container.querySelector(`[aria-controls="${POPPED_OUT}:turn-1-body"]`)
    if (!toggle) throw new Error('No changed-files card yet.')
    return toggle
  })
  fireEvent.click(card)
  expect(card.getAttribute('aria-expanded')).toBe('true')
  act(() => {
    useDiffScopeStore.getState().selectTurn(String(POPPED_OUT), 'turn-1')
    useTerminalStore.getState().setPanelHeight(String(POPPED_OUT), 400)
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
  view.unmount()

  const outside = [...new Set(written)].filter((key) => !allowed(key))
  expect(outside).toEqual([])
  // Its Session's project opens in the pop-out's copy only (window-local `setProjectPath`).
  expect(updateSettings).not.toHaveBeenCalled()
})
