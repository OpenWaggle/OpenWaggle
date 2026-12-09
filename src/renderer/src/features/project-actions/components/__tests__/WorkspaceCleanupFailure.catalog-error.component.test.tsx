import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import type { WorkspacePreparation } from '@shared/types/workspace-preparation'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { catalogWith, execution, snapshot } from './workspace-setup-fixtures'

const host = vi.hoisted(() => ({
  manage: vi.fn<(request: ActionManagementRequest) => Promise<ActionManagementResult>>(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    manageProjectActions: host.manage,
  }),
}))

import { WorkspaceCleanupFailure } from '../WorkspaceCleanupFailure'

let preparation: WorkspacePreparation

beforeEach(() => {
  host.manage.mockImplementation(async ({ operation }) => {
    if (operation.type === 'catalog') return { type: 'catalog', catalog: catalogWith(null) }
    return { type: 'preparation', preparation }
  })
})

function renderFailure() {
  renderWithQueryClient(
    <WorkspaceCleanupFailure
      projectPath="/repo"
      initial={preparation}
      mismatch={{ generationMismatch: false }}
      busy={false}
      onRetry={vi.fn()}
      onDeleteAnyway={vi.fn()}
      onForceRemove={vi.fn()}
    />,
  )
}

/*
 * Review of QA round 5 (P6-14): a deleted worktree read "Current project configuration: This
 * Session's worktree folder no longer exists. Cleanup uses the saved workspace snapshot."
 */
describe('WorkspaceCleanupFailure catalog error', () => {
  it('says plainly when the Session folder no longer exists', () => {
    const sentence = "This Session's worktree folder no longer exists."
    preparation = snapshot(null, {
      cleanup: execution('failed'),
      catalogError: sentence,
      catalogErrorCode: 'folder-missing',
    })
    renderFailure()

    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(new RegExp(`^${sentence}$`, 'u'))
    expect(screen.queryByText(/Current project configuration/u)).not.toBeInTheDocument()
  })

  it('still names an unreadable project configuration and the snapshot cleanup uses', () => {
    preparation = snapshot(null, {
      cleanup: execution('failed'),
      catalogError: 'The shared actions file is invalid.',
    })
    renderFailure()

    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
      'Current project configuration: The shared actions file is invalid. Cleanup uses the saved workspace snapshot.',
    )
  })
})
