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
import {
  catalogWith,
  CLEANUP,
  COMMAND_SETUP,
  execution,
  snapshot,
  TASK_SETUP,
} from './workspace-setup-fixtures'

/*
 * Workspace setup is one component rendered by two surfaces (ADR 0073). The fake Host answers
 * each operation from `catalog` and `preparation`; both surfaces read it the same way.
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
const SCOPE = { projectPath: '/repo', sessionId: SESSION } as const

let catalog: ActionCatalog
let preparation: WorkspacePreparation | null

async function answer({ operation }: ActionManagementRequest) {
  const { type } = operation
  if (type === 'catalog') return { type, catalog }
  if (type === 'runs') return { type, runs: [] }
  // Every change answers with the state the test arranged; the cases assert the request.
  return { type: 'preparation', preparation } satisfies ActionManagementResult
}

type Surface = 'panel' | 'summary'
interface RenderOptions {
  readonly inSession?: boolean
  readonly worktree?: boolean
}

function renderSurface(
  surface: Surface,
  { inSession = true, worktree = true }: RenderOptions = {},
) {
  useChatStore.setState({
    activeSession: inSession
      ? fromPartial<SessionDetail>({
          id: SESSION,
          projectPath: '/repo',
          ...(worktree ? { worktreePath: '/worktrees/repo' } : {}),
        })
      : null,
  })
  return renderWithQueryClient(
    surface === 'panel' ? (
      <ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />
    ) : (
      <WorkspacePreparationStatus scope={SCOPE} surface="summary" worktree={worktree} />
    ),
  )
}

const section = () => screen.findByRole('region', { name: 'Workspace setup' })
const operations = () => host.manage.mock.calls.map(([request]) => request.operation.type)

/** The surface after every read it makes settled, for a case that expects nothing to appear. */
async function settled(client: ReturnType<typeof renderSurface>['client']) {
  await waitFor(() => expect(operations()).toContain('catalog'))
  await waitFor(() => expect(client.isFetching()).toBe(0))
}

const initialChat = useChatStore.getInitialState()
const initialActionPanel = useActionPanelStore.getInitialState()

beforeEach(() => {
  vi.clearAllMocks()
  catalog = catalogWith(COMMAND_SETUP)
  preparation = snapshot(COMMAND_SETUP)
  host.manage.mockImplementation(answer)
  useActionPanelStore.setState({ request: null, drafts: {} })
})

afterEach(() => {
  useChatStore.setState(initialChat, true)
  useActionPanelStore.setState(initialActionPanel, true)
  localStorage.clear()
})

const SURFACES = [{ surface: 'panel' }, { surface: 'summary' }] as const satisfies readonly {
  readonly surface: Surface
}[]

describe.each(SURFACES)('Workspace setup in the $surface', ({ surface }) => {
  it.each([
    {
      status: 'idle',
      setup: execution('idle'),
      buttons: ['Run setup'],
      absent: ['Stop setup', 'Retry setup', 'Continue anyway', 'Check the setup'],
      click: { name: 'Run setup', type: 'run-preparation', phase: 'setup', expectedRevision: 4 },
    },
    {
      status: 'succeeded',
      setup: execution('succeeded', { exitCode: 0 }),
      buttons: ['Run setup'],
      absent: ['Stop setup', 'Retry setup', 'Continue anyway', 'Check the setup'],
    },
    {
      status: 'running',
      setup: execution('running', { attemptId: 'attempt-1' }),
      buttons: ['Stop setup', 'Setting up…'],
      absent: ['Run setup', 'Retry setup', 'Continue anyway'],
      click: { name: 'Stop setup', type: 'stop-setup', attemptId: 'attempt-1' },
    },
    {
      status: 'failed',
      setup: execution('failed', { exitCode: 1, error: 'Setup exited with 1.' }),
      buttons: ['Retry setup', 'Continue anyway'],
      absent: ['Run setup', 'Stop setup'],
      click: {
        name: 'Continue anyway',
        type: 'skip-preparation',
        phase: 'setup',
        expectedRevision: 4,
      },
    },
  ])('shows a $status setup with its command and controls', async (row) => {
    preparation = snapshot(COMMAND_SETUP, { setup: row.setup })
    renderSurface(surface)

    const view = within(await section())
    expect(await view.findByText('pnpm install')).toBeVisible()
    expect(view.getByText(`Setup: ${row.status}`)).toBeVisible()
    for (const name of row.buttons) expect(view.getByRole('button', { name })).toBeVisible()
    for (const name of row.absent) {
      expect(view.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    if (row.click) {
      const { name, ...operation } = row.click
      fireEvent.click(view.getByRole('button', { name }))
      await waitFor(() => expect(host.manage).toHaveBeenCalledWith({ scope: SCOPE, operation }))
    }
  })

  it('asks for a review before Run setup and opens it by itself', async () => {
    preparation = snapshot(COMMAND_SETUP, {
      review: 'required',
      setup: execution('review-required'),
    })
    renderSurface(surface)

    const view = within(await section())
    expect(await view.findByRole('button', { name: 'Check the setup' })).toBeEnabled()
    expect(view.getByRole('button', { name: 'Run setup' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Continue anyway' })).toBeEnabled()
    await waitFor(() => expect(useActionPanelStore.getState().request?.kind).toBe('review'))
  })

  it.each([
    { kind: 'command', setup: COMMAND_SETUP, shows: 'pnpm install' },
    { kind: 'task reference', setup: TASK_SETUP, shows: 'bootstrap · website/package.json' },
  ])('names the $kind a setup runs', async ({ setup, shows }) => {
    preparation = snapshot(setup)
    renderSurface(surface)

    const view = within(await section())
    expect(await view.findByText(shows)).toBeVisible()
    expect(view.getByText('Setup command')).toBeVisible()
  })

  it.each([
    { where: 'worktree', worktree: true, says: 'This worktree was created without setup.' },
    { where: 'local checkout', worktree: false, says: 'This checkout was created without setup.' },
  ])(
    'says a $where was created without setup and adopts the project setup on request',
    async ({ worktree, says }) => {
      preparation = snapshot(null, { updateAvailable: true, revision: 6 })
      renderSurface(surface, { worktree })

      const view = within(await section())
      expect(await view.findByText(says)).toBeVisible()
      expect(view.getByText('pnpm install')).toBeVisible()
      // Nothing to run in the snapshot: no Run setup, and nothing starts by itself.
      expect(view.queryByRole('button', { name: /Run setup|Retry setup/ })).not.toBeInTheDocument()
      expect(operations()).not.toContain('run-preparation')

      fireEvent.click(view.getByRole('button', { name: 'Use the project’s setup' }))
      await waitFor(() =>
        expect(host.manage).toHaveBeenCalledWith({
          scope: SCOPE,
          operation: { type: 'adopt-preparation', expectedRevision: 6 },
        }),
      )
      expect(operations()).not.toContain('run-preparation')
    },
  )

  it('lets a checkout with no snapshot choose the profile and shows what it runs', async () => {
    preparation = null
    renderSurface(surface)

    const view = within(await section())
    expect(await view.findByText('pnpm install')).toBeVisible()
    fireEvent.click(view.getByRole('button', { name: 'Use this profile' }))
    await waitFor(() =>
      expect(host.manage).toHaveBeenCalledWith({
        scope: SCOPE,
        operation: { type: 'select-preparation', profileId: 'default', expectedRevision: 0 },
      }),
    )
  })

  it.each([
    { state: 'no snapshot', value: null },
    { state: 'a snapshot without setup', value: snapshot(null) },
  ])(
    'has nothing to say when the project has no setup and the workspace has $state',
    async (row) => {
      catalog = catalogWith(null)
      preparation = row.value
      const { client } = renderSurface(surface)
      await settled(client)

      if (surface === 'summary') {
        expect(screen.queryByRole('region', { name: 'Workspace setup' })).not.toBeInTheDocument()
        return
      }
      const view = within(await section())
      expect(
        view.getByText('Nothing runs when OpenWaggle creates a worktree for this project.'),
      ).toBeVisible()
      expect(view.queryByRole('button', { name: /Run setup/ })).not.toBeInTheDocument()
      fireEvent.click(view.getByRole('button', { name: 'Set up new worktrees' }))
      expect(useActionPanelStore.getState().request).toEqual({
        kind: 'preparation',
        scope: SCOPE,
        phase: 'setup',
        profileId: 'default',
        origin: 'session',
      })
    },
  )

  // Regression: a cleanup-only change used to surface "Adopt updated profile" in Summary; an
  // empty-setup snapshot must not hide it.
  it('keeps the profile update when only a cleanup changed, and never offers Run setup', async () => {
    catalog = catalogWith(null, 'enabled', CLEANUP)
    preparation = snapshot(null, { updateAvailable: true, revision: 9 })
    renderSurface(surface)

    const view = within(await section())
    expect(await view.findByText('A newer profile version is available')).toBeVisible()
    expect(view.queryByText(/Nothing runs when OpenWaggle/)).not.toBeInTheDocument()
    expect(view.queryByRole('button', { name: /Run setup|Retry setup/ })).not.toBeInTheDocument()
    expect(view.queryByRole('button', { name: 'Set up new worktrees' })).not.toBeInTheDocument()

    fireEvent.click(view.getByRole('button', { name: 'Adopt updated profile' }))
    await waitFor(() =>
      expect(host.manage).toHaveBeenCalledWith({
        scope: SCOPE,
        operation: { type: 'adopt-preparation', expectedRevision: 9 },
      }),
    )
    expect(operations()).not.toContain('run-preparation')
  })
})

describe('Workspace setup in the Project Actions panel', () => {
  it('sits above the saved actions', async () => {
    renderSurface('panel')

    const setup = await section()
    const heading = screen.getByText('Run in this session’s workspace')
    expect(setup.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The setup is not an action: the list holds only the saved actions.
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(1)
    expect(within(rows[0] ?? document.body).queryByText('pnpm install')).toBeNull()
  })

  it('shows only the configured command with no run controls when no session is open', async () => {
    renderSurface('panel', { inSession: false })

    const view = within(await section())
    expect(await view.findByText('pnpm install')).toBeVisible()
    expect(view.getByText('Runs in each new worktree before the agent’s first turn.')).toBeVisible()
    expect(view.queryByRole('button')).not.toBeInTheDocument()
    expect(operations()).not.toContain('preparation')
  })

  it('offers the placeholder when no session is open and the project has no setup', async () => {
    catalog = catalogWith(null)
    renderSurface('panel', { inSession: false })

    const view = within(await section())
    fireEvent.click(await view.findByRole('button', { name: 'Set up new worktrees' }))
    expect(useActionPanelStore.getState().request).toEqual({
      kind: 'preparation',
      scope: { projectPath: '/repo' },
      phase: 'setup',
      profileId: 'default',
      origin: 'session',
    })
    expect(operations()).not.toContain('preparation')
  })
})
