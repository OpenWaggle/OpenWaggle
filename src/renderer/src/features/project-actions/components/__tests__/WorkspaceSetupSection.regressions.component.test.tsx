import type { ActionCatalog } from '@shared/types/action-definitions'
import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useActionPanelStore } from '../../state/action-panel-store'
import { catalogWith, COMMAND_SETUP, execution, snapshot } from './workspace-setup-fixtures'

/*
 * Regressions found in review of the Workspace setup section (ADR 0073): a Session switch must
 * not carry one Session's pending setup change into the next, a workspace never names another
 * profile's setup, and an unreadable project configuration still says so.
 */
const host = vi.hoisted(() => ({
  manage: vi.fn<(request: ActionManagementRequest) => Promise<ActionManagementResult>>(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: host.manage,
  }),
}))
// Settings links target the app route tree, which a component test does not build.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

import { ProjectActionsSurface } from '../ProjectActionsSurface'
import { WorkspacePreparationStatus } from '../WorkspacePreparationStatus'

const SESSION = SessionId('session')

let catalog: ActionCatalog
let preparation: WorkspacePreparation | null

async function answer({ operation }: ActionManagementRequest) {
  const { type } = operation
  if (type === 'catalog') return { type, catalog }
  if (type === 'runs') return { type, runs: [] }
  return { type: 'preparation', preparation } satisfies ActionManagementResult
}

function openSession(id: SessionId) {
  useChatStore.setState({
    activeSessionId: id,
    activeSession: fromPartial<SessionDetail>({
      id,
      projectPath: '/repo',
      worktreePath: `/worktrees/${id}`,
    }),
  })
}

/** The section as rendered now; it remounts on a Session switch, so never hold an old one. */
const currentSection = () => within(screen.getByRole('region', { name: 'Workspace setup' }))

const initialChat = useChatStore.getInitialState()
const initialActionPanel = useActionPanelStore.getInitialState()

beforeEach(() => {
  vi.clearAllMocks()
  catalog = catalogWith(COMMAND_SETUP)
  preparation = snapshot(COMMAND_SETUP)
  host.manage.mockImplementation(answer)
  openSession(SESSION)
})

afterEach(() => {
  useChatStore.setState(initialChat, true)
  useActionPanelStore.setState(initialActionPanel, true)
  localStorage.clear()
})

describe('Workspace setup review regressions', () => {
  it('drops a pending setup change when another session is opened', async () => {
    host.manage.mockImplementation(async (request) =>
      request.operation.type === 'run-preparation' ? new Promise(() => undefined) : answer(request),
    )
    renderWithQueryClient(<ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Run setup' }))
    await waitFor(() =>
      expect(currentSection().getByRole('button', { name: 'Run setup' })).toBeDisabled(),
    )

    openSession(SessionId('other'))
    await waitFor(() =>
      expect(currentSection().getByRole('button', { name: 'Run setup' })).toBeEnabled(),
    )
  })

  it('never names another profile’s setup for a workspace on a profile without one', async () => {
    catalog = catalogWith({ ...COMMAND_SETUP, profileId: 'web' })
    preparation = snapshot(null)
    renderWithQueryClient(<ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />)

    expect(await screen.findByText(/Nothing runs when OpenWaggle/)).toBeVisible()
    expect(currentSection().queryByText('pnpm install')).not.toBeInTheDocument()
    expect(
      currentSection().queryByRole('button', { name: 'Use the project’s setup' }),
    ).not.toBeInTheDocument()
  })

  // QA round 5 (P6-14): a deleted worktree showed "Current project configuration: ENOENT: …".
  it('says plainly when the Session folder no longer exists', async () => {
    const sentence = "This Session's worktree folder no longer exists."
    preparation = snapshot(null, { catalogError: sentence, catalogErrorCode: 'folder-missing' })
    host.manage.mockImplementation(async (request) => {
      if (request.operation.type === 'catalog') throw new Error('ENOENT: realpath')
      return answer(request)
    })
    renderWithQueryClient(
      <WorkspacePreparationStatus
        scope={{ projectPath: '/repo', sessionId: SESSION }}
        surface="summary"
        worktree
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(new RegExp(`^${sentence}$`, 'u'))
    expect(screen.queryByText(/Current project configuration/u)).not.toBeInTheDocument()
  })

  it('still shows the catalog error when the project configuration cannot be read', async () => {
    preparation = snapshot(null, { catalogError: 'The shared actions file is invalid.' })
    host.manage.mockImplementation(async (request) => {
      if (request.operation.type === 'catalog') throw new Error('Unreadable actions file.')
      return answer(request)
    })
    renderWithQueryClient(
      <WorkspacePreparationStatus
        scope={{ projectPath: '/repo', sessionId: SESSION }}
        surface="summary"
        worktree
      />,
    )

    expect(await screen.findByText(/The shared actions file is invalid\./)).toBeVisible()
    expect(
      currentSection().queryByRole('button', { name: /Run setup|Retry setup/ }),
    ).not.toBeInTheDocument()
  })
  /*
   * QA round 20: after "Keep it off" the Host keeps the setup's status review-required, with its
   * review sentence, until the next send settles it. The launch card read the setup's own state
   * and said "kept off"; Session Summary said "Setup: review required" in red until Retry.
   */
  it.each([
    ['disabled', 'Setup: kept off, it will be skipped'],
    ['enabled', 'Setup: checked, it runs when the task starts'],
  ] as const)(
    'says a reviewed setup (%s) as the launch card does, not as review required',
    async (review, line) => {
      preparation = snapshot(COMMAND_SETUP, {
        review,
        setup: execution('review-required', {
          error: 'Review this Workspace’s preparation snapshot before execution.',
        }),
      })
      renderWithQueryClient(
        <WorkspacePreparationStatus
          scope={{ projectPath: '/repo', sessionId: SESSION }}
          surface="summary"
          worktree
        />,
      )

      expect(await screen.findByText(line)).toBeVisible()
      expect(screen.queryByText(/Review this Workspace/u)).not.toBeInTheDocument()
      expect(currentSection().queryByRole('button', { name: 'Continue anyway' })).toBeNull()
    },
  )

  // Opening the review takes the right side and unmounts the panel; closing it remounts the
  // panel. The review opens by itself once per revision, not again on every remount.
  it('opens a required review by itself only once when the panel remounts', async () => {
    preparation = snapshot(COMMAND_SETUP, {
      review: 'required',
      setup: execution('review-required'),
    })
    const panel = <ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />
    const first = renderWithQueryClient(panel)
    await waitFor(() => expect(useActionPanelStore.getState().request?.kind).toBe('review'))
    first.unmount()

    useActionPanelStore.getState().closePanel()
    renderWithQueryClient(panel)
    expect(await screen.findByRole('button', { name: 'Check the setup' })).toBeEnabled()
    expect(useActionPanelStore.getState().request).toBeNull()
  })
})
