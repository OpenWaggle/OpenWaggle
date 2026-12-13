import { MessageId, SessionId, WorkingPath } from '@shared/types/brand'
import type { GitStatusSummary } from '@shared/types/git'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useGitStore } from '@/features/git/state'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'

/*
 * The pop-out's header over the real chat, Session, Git and preference stores. A test file mocks
 * `@/shared/lib/ipc` with `headerBridge()` and nothing else; the stores hold what the pop-out read
 * through it.
 */

export const SESSION = SessionId('popped-out')
const PROJECT = '/repo/openwaggle'
export const BRANCH = 'feature/pop'

function gitStatus() {
  const status: GitStatusSummary = {
    branch: BRANCH,
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    changedFiles: [],
    clean: true,
    ahead: 0,
    behind: 0,
  }
  return status
}

/**
 * The bridge members the header reaches: Return to app, rename, the Git status it shows, and the
 * catalog the stores read again after a rename.
 */
function headerBridge(catalog: readonly SessionSummary[]) {
  return {
    returnSessionPopOut: vi.fn(async (_request: object) => ({ sessionId: null })),
    updateSessionTitle: vi.fn(async (_sessionId: SessionId, _title: string) => undefined),
    getGitStatus: vi.fn(async (_workingPath: string) => gitStatus()),
    listSessionCatalogPage: vi.fn(async (archived: boolean) => ({
      sessions: archived ? [] : [...catalog],
    })),
    listPinnedSessions: vi.fn(async () => []),
  }
}

export function catalogSession(overrides: Partial<SessionSummary> = {}) {
  const session: SessionSummary = {
    id: SESSION,
    title: 'From the catalog',
    projectPath: PROJECT,
    messageCount: 2,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
  return session
}

function sessionDetail(title: string) {
  const detail: SessionDetail = {
    id: SESSION,
    title,
    projectPath: PROJECT,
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

/**
 * The pop-out as it starts, its bridge in `holder.api`: the catalog read, no Session detail yet,
 * the project open.
 */
export function startPopOutHeader(
  holder: { api: object },
  catalog: readonly SessionSummary[] = [catalogSession()],
) {
  const bridge = headerBridge(catalog)
  holder.api = bridge
  useChatStore.setState({ activeSessionId: null, activeSession: null, draftSession: null })
  useSessionStore.setState({
    sessions: [...catalog],
    archivedSessions: [],
    activeSessionTree: null,
  })
  useSessionSummaryUIStore.setState({ panels: {} })
  useGitStore.setState({ statusByWorkingPath: {} })
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: PROJECT } })
  return bridge
}

/** Its Session's detail arrives with `title`, and its working tree's Git status is read. */
export async function showSession(title = 'Pop-out session') {
  act(() => {
    useChatStore.setState({ activeSessionId: SESSION })
    useChatStore.getState().upsertSession(sessionDetail(title))
  })
  await act(() => useGitStore.getState().refreshStatus(WorkingPath(PROJECT)))
}

/** The Summary is there to toggle, docked (`autoHidden: false`) or floating over the chat. */
export function offerSummary(autoHidden = false) {
  act(() => {
    useSessionSummaryUIStore
      .getState()
      .syncPanel(String(SESSION), { available: true, autoHidden, rightSidebarOpen: false })
  })
}
