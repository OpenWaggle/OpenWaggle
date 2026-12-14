import { workspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import { SessionId } from '@shared/types/brand'
import type { PreparationStatus, WorkspacePreparation } from '@shared/types/workspace-preparation'
import { screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useActionPanelStore } from '../../state/action-panel-store'
import { COMMAND_SETUP, execution, snapshot } from './workspace-setup-fixtures'

const host = vi.hoisted(() => ({
  manage: vi.fn<(request: ActionManagementRequest) => Promise<ActionManagementResult>>(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: host.manage,
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))

import { WorkspacePreparationStatus } from '../WorkspacePreparationStatus'

const SCOPE = { projectPath: '/repo', sessionId: SessionId('session') } as const
let preparation: WorkspacePreparation | null = null
const initialActionPanel = useActionPanelStore.getInitialState()

beforeEach(() => {
  vi.clearAllMocks()
  host.manage.mockImplementation(async () => ({ type: 'preparation', preparation }))
})

afterEach(() => {
  useActionPanelStore.setState(initialActionPanel, true)
})

/** The buttons a sentence names, each in double quotes. */
function quotedLabels(message: string) {
  return [...message.matchAll(/"([^"]+)"/g)].map((match) => match[1])
}

/*
 * QA round 17 (D17-4): a run whose worktree's setup is blocked says what to choose in Workspace
 * setup. Each button it names is one Workspace setup shows, enabled, in that status, by the exact
 * label the person reads there.
 */
describe('the sentence of a run that Workspace setup blocks', () => {
  it.each([
    {
      status: 'review-required',
      review: 'required',
      names: ['Check the setup', 'Continue anyway'],
    },
    { status: 'failed', review: 'enabled', names: ['Retry setup', 'Continue anyway'] },
    { status: 'idle', review: 'enabled', names: ['Run setup'] },
  ] as const satisfies readonly {
    readonly status: PreparationStatus
    readonly review: 'enabled' | 'required'
    readonly names: readonly string[]
  }[])('names the $status setup buttons as Workspace setup labels them', async (row) => {
    preparation = snapshot(COMMAND_SETUP, { review: row.review, setup: execution(row.status) })
    renderWithQueryClient(<WorkspacePreparationStatus scope={SCOPE} surface="summary" worktree />)

    const view = within(await screen.findByRole('region', { name: 'Workspace setup' }))
    await view.findByText('pnpm install')
    const named = quotedLabels(workspaceSetupBlockedMessage(row.status))
    expect(named).toEqual(row.names)
    for (const name of row.names) expect(view.getByRole('button', { name })).toBeEnabled()
  })
})
