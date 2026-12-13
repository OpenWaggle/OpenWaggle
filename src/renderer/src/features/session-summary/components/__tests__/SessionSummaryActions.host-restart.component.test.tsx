import { SessionId } from '@shared/types/brand'
import { act, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspacePreparationStatus } from '@/features/project-actions/components'
import { FAILED_READ_RETRY_MS } from '@/queries/failed-read-retry'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ActionRunsSummarySection } from '../ActionRunsSummarySection'

const mocks = vi.hoisted(() => {
  const resync: { handler: (() => void) | null } = { handler: null }
  return { manageProjectActions: vi.fn(), resync }
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: mocks.manageProjectActions,
    onSessionHostResyncRequired: (handler: () => void) => {
      mocks.resync.handler = handler
      return () => {
        mocks.resync.handler = null
      }
    },
  }),
}))

let useSessionHostRefresh: typeof import('@/shell/useSessionHostRefresh').useSessionHostRefresh
beforeAll(async () => {
  ;({ useSessionHostRefresh } = await import('@/shell/useSessionHostRefresh'))
}, COLD_IMPORT_TIMEOUT_MS)

const FLUSH_MS = 50
const SESSION = SessionId('session-1')
const PROJECT = '/project'
const RUN = {
  id: 'run-1',
  status: 'completed',
  action: { id: 'build', name: 'Build' },
  exitCode: 0,
  startedAt: 1,
  endedAt: 2,
}

/** The Host stops: every Project Actions read is refused. It is back once `hostBack` is set. */
let hostBack = false
function answer(request: { readonly operation: { readonly type: string } }) {
  if (!hostBack) return Promise.reject(electronInvokeError('project-actions:manage'))
  if (request.operation.type === 'runs') return Promise.resolve({ type: 'runs', runs: [RUN] })
  if (request.operation.type === 'preparation') {
    return Promise.resolve({ type: 'preparation', preparation: null })
  }
  // The catalog stays unread, so Workspace setup shows nothing once its own read succeeds.
  return new Promise(() => {})
}

function HostRefresh() {
  useSessionHostRefresh({
    activeSessionId: SESSION,
    loadChatSessions: async () => {},
    loadSessionTrees: async () => {},
    updateSessionTitle: () => {},
    refreshCatalogSessions: async () => {},
    refreshSession: async () => {},
    refreshSessionTree: async () => {},
  })
  return null
}

function renderSummaryActions() {
  return renderWithQueryClient(
    <>
      <HostRefresh />
      <WorkspacePreparationStatus
        scope={{ projectPath: PROJECT, sessionId: SESSION }}
        surface="summary"
        worktree
      />
      <ActionRunsSummarySection sessionId={SESSION} projectPath={PROJECT} />
    </>,
  )
}

/** Lets the answers in flight land: React Query reports them on a zero-delay timer. */
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(FLUSH_MS)
  })
}

/*
 * QA round 2, finding 3: after a Host restart, Summary > Actions stayed on "Reconnecting to
 * actions…" and Workspace setup on the stopping Host's refusal until another Session was opened.
 * Neither read retried, and the Host's resync did not read them again.
 */
describe('Session Summary actions after a Session Host restart', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    hostBack = false
    mocks.manageProjectActions.mockReset().mockImplementation(answer)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads again when the Host asks the window to resync', async () => {
    renderSummaryActions()
    await flush()
    expect(screen.getByText('Reconnecting to actions…')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(HOST_STOPPING_SENTENCE)
    expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking remote method')

    hostBack = true
    await act(async () => mocks.resync.handler?.())
    await flush()

    expect(screen.getByText('Build')).toBeInTheDocument()
    expect(screen.queryByText('Reconnecting to actions…')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('reads again by itself when no resync arrives', async () => {
    renderSummaryActions()
    await flush()
    expect(screen.getByText('Reconnecting to actions…')).toBeInTheDocument()

    hostBack = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FAILED_READ_RETRY_MS - FLUSH_MS)
    })
    await flush()

    expect(screen.getByText('Build')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
