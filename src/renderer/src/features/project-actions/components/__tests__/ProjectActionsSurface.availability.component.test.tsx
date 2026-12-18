import type { ActionCatalog, ProjectTaskDiscovery } from '@shared/types/action-definitions'
import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { actionCatalog, TEST_ACTION } from './native-action-fixtures'

/*
 * Only the preload and the router are replaced. The fake Host answers the catalog with two saved
 * scripts and discovery with the reason it left one of them out.
 */
const host = vi.hoisted(() => ({
  manage: vi.fn<(request: ActionManagementRequest) => Promise<ActionManagementResult>>(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: host.manage,
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

import { ProjectActionsSurface } from '../ProjectActionsSurface'

function scriptAction(id: string, directory: string) {
  return {
    ...TEST_ACTION,
    id,
    name: id,
    invocation: {
      type: 'task' as const,
      task: {
        provider: 'package-script' as const,
        source: `${directory}/package.json`,
        directory,
        task: 'test',
      },
    },
  }
}
const FRONTEND = scriptAction('frontend-test', 'frontend')
const WEBSITE = scriptAction('website-test', 'website')
const REASON =
  'frontend is not a workspace of this project. Add it to "workspaces" in package.json to run its scripts.'
const REMOVED = 'This saved task is no longer available in the workspace.'

function serve(discovery: ProjectTaskDiscovery, saved = [FRONTEND, WEBSITE]) {
  const catalog: ActionCatalog = {
    ...actionCatalog(),
    actions: saved.map((definition) => ({ source: 'project' as const, definition })),
  }
  host.manage.mockImplementation(async ({ operation }) => {
    if (operation.type === 'catalog') return { type: 'catalog', catalog }
    if (operation.type === 'runs') return { type: 'runs', runs: [] }
    if (operation.type === 'preparation') return { type: 'preparation', preparation: null }
    if (operation.type === 'discover') return { type: 'discovery', discovery }
    throw new Error(`Unexpected operation ${operation.type}`)
  })
}

const initialChat = useChatStore.getInitialState()

describe('ProjectActionsSurface availability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({
      activeSession: fromPartial<SessionDetail>({ id: SessionId('session'), projectPath: '/repo' }),
    })
  })

  afterEach(() => {
    useChatStore.setState(initialChat, true)
    localStorage.clear()
  })

  it('says why a script outside the workspaces cannot run, and keeps "no longer available" for a removed one', async () => {
    serve({
      tasks: [],
      diagnostics: [],
      refused: [
        {
          reference: FRONTEND.invocation.task,
          refusal: { type: 'not-a-workspace', directory: 'frontend', declaredIn: 'package.json' },
        },
      ],
    })
    renderWithQueryClient(<ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />)

    expect(await screen.findByText(REASON)).toBeVisible()
    const run = screen.getByRole('button', { name: 'Run frontend-test' })
    expect(run).toBeDisabled()
    expect(run).toHaveAttribute('title', REASON)
    expect(screen.getByText(REMOVED)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Run website-test' })).toBeDisabled()
  })

  /*
   * PR #658 review P3: Host events read the catalog again but not discovery, so an action the
   * agent saved showed "no longer available" until the window was focused again.
   */
  it('reads discovery again when another Session saves a refused script', async () => {
    const refused = {
      tasks: [],
      diagnostics: [],
      refused: [
        {
          reference: FRONTEND.invocation.task,
          refusal: {
            type: 'not-a-workspace' as const,
            directory: 'frontend',
            declaredIn: 'package.json' as const,
          },
        },
      ],
    }
    serve({ tasks: [], diagnostics: [] }, [WEBSITE])
    const { client } = renderWithQueryClient(
      <ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />,
    )
    expect(await screen.findByText(REMOVED)).toBeVisible()

    serve(refused)
    await client.invalidateQueries({ queryKey: ['native-actions', '/repo', 'session', 'catalog'] })

    expect(await screen.findByText(REASON)).toBeVisible()
  })

  it('names pnpm-workspace.yaml for a pnpm project', async () => {
    serve({
      tasks: [],
      diagnostics: [],
      refused: [
        {
          reference: FRONTEND.invocation.task,
          refusal: {
            type: 'not-a-workspace',
            directory: 'frontend',
            declaredIn: 'pnpm-workspace.yaml',
          },
        },
      ],
    })
    renderWithQueryClient(<ProjectActionsSurface projectPath="/repo" onShowRunOutput={vi.fn()} />)

    expect(
      await screen.findByText(
        'frontend is not a workspace of this project. Add it to "packages" in pnpm-workspace.yaml to run its scripts.',
      ),
    ).toBeVisible()
    expect(screen.queryByText(REASON)).not.toBeInTheDocument()
  })
})
