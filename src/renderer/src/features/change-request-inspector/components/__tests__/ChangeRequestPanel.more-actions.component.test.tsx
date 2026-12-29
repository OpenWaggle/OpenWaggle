import { WorkingPath } from '@shared/types/brand'
import type {
  ChangeRequestCapabilities,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type { ChangeRequestViewerPermissions } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  panelSnapshot,
  REQUEST_URL,
  requestDetails,
  resetInspectorApi,
} from './inspector-fixtures'

/* Story 31: the request's lifecycle actions in the inspector, as the Pull requests page has them. */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const MENU = 'More actions for this pull request'

function readAs({
  state = 'open',
  actions,
  permissions = null,
  behindBase = false,
  autoMerge = false,
}: {
  readonly state?: VcsChangeRequestDetails['state']
  readonly actions: ChangeRequestCapabilities['actions']
  readonly permissions?: ChangeRequestViewerPermissions | null
  readonly behindBase?: boolean
  readonly autoMerge?: boolean
}) {
  const base = pageDetail({
    actions,
    updateBranchMethods: ['merge'],
    mergeMethods: ['merge', 'squash'],
  })
  if (!base.ok) throw new Error('The fixture reads.')
  const detail: ChangeRequestOutcome<ChangeRequestPageDetail> = {
    ok: true,
    value: {
      ...base.value,
      permissions,
      detail: {
        ...base.value.detail,
        state,
        behindBase,
        autoMerge: { enabled: autoMerge, method: autoMerge ? 'squash' : null },
      },
    },
  }
  inspectorApi.getChangeRequestPanel.mockResolvedValue(panelSnapshot(requestDetails({ state })))
  answerReads({ detail })
}

async function showPanel() {
  renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
  await screen.findByRole('heading', { name: 'Ship lifecycle panel' })
}

async function openMenu() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: MENU }))
  return { user, menu: await screen.findByRole('menu', { name: MENU }) }
}

function itemNames(menu: HTMLElement) {
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
}

describe('the inspector’s More actions', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  // Failed before `ChangeRequestMoreActions` existed: the inspector had Merge and nothing else.
  it('offers what the host and the person allow on an open request, beside Merge', async () => {
    readAs({ actions: ['draft', 'close', 'update-branch', 'reopen'], behindBase: true })
    await showPanel()

    const { menu } = await openMenu()

    expect(itemNames(menu)).toEqual([
      'Convert to draft',
      'Update branch with a merge',
      'Close pull request',
    ])
  })

  it('leaves out what the person may not do', async () => {
    readAs({
      state: 'draft',
      actions: ['ready', 'close'],
      permissions: {
        actions: ['ready'],
        mergeMethods: [],
        edit: false,
        comment: false,
        resolveThreads: false,
        reviewVerdicts: [],
        requestReviewers: false,
        labels: false,
      },
    })
    await showPanel()

    const { menu } = await openMenu()

    expect(itemNames(menu)).toEqual(['Mark ready for review'])
  })

  it('shows no menu where the request takes none of them', async () => {
    readAs({ actions: [] })
    await showPanel()

    await screen.findByRole('button', { name: 'Merge' })
    expect(screen.queryByRole('button', { name: MENU })).toBeNull()
  })

  it('sits beside the host’s button once the request is closed', async () => {
    readAs({ state: 'closed', actions: ['reopen', 'delete-branch'] })
    await showPanel()

    const { menu } = await openMenu()

    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
    expect(itemNames(menu)).toEqual(['Reopen pull request', 'Delete branch'])
  })

  it('writes through the page’s write and reads the panel again once it is done', async () => {
    readAs({ actions: ['close'] })
    await showPanel()
    const reads = inspectorApi.getChangeRequestPanel.mock.calls.length
    const { user, menu } = await openMenu()

    await user.click(within(menu).getByRole('menuitem', { name: 'Close pull request' }))

    expect(inspectorApi.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'close' },
    )
    await waitFor(() =>
      expect(inspectorApi.getChangeRequestPanel.mock.calls.length).toBeGreaterThan(reads),
    )
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('says why under the controls when the host refuses', async () => {
    readAs({ actions: ['close'] })
    inspectorApi.writeChangeRequest.mockResolvedValue({
      status: 'refused',
      code: 'forbidden',
      message: 'GitHub says you may not close this pull request.',
    })
    await showPanel()
    const { user, menu } = await openMenu()

    await user.click(within(menu).getByRole('menuitem', { name: 'Close pull request' }))

    expect(
      await screen.findByText('GitHub says you may not close this pull request.'),
    ).toBeVisible()
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent !== '')).toBe(true)
  })
})

describe('auto-merge in the inspector', () => {
  const AUTO_MERGE = ['merge', 'enable-auto-merge', 'disable-auto-merge'] as const

  beforeEach(() => {
    resetInspectorApi()
  })

  // Failed before `AutoMergeItem` joined `ChangeRequestMoreActions`: only the page offered it.
  it('turns on with the method chosen beside Merge, pinned to the head the inspector shows', async () => {
    readAs({ actions: [...AUTO_MERGE] })
    await showPanel()
    await userEvent.setup().selectOptions(screen.getByLabelText('Merge method'), 'squash')
    const { user, menu } = await openMenu()

    await user.click(within(menu).getByRole('menuitem', { name: 'Merge when checks pass' }))

    expect(inspectorApi.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'enable-auto-merge', method: 'squash', expectedHeadCommit: 'abcdef1234567890' },
    )
  })

  it('turns off once it is on', async () => {
    readAs({ actions: [...AUTO_MERGE], autoMerge: true })
    await showPanel()
    const { user, menu } = await openMenu()

    await user.click(within(menu).getByRole('menuitem', { name: 'Turn off auto-merge' }))

    expect(inspectorApi.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'disable-auto-merge' },
    )
  })

  it('names the host when new commits arrived, since the inspector has no Commits tab', async () => {
    readAs({ actions: [...AUTO_MERGE] })
    inspectorApi.writeChangeRequest.mockResolvedValue({
      status: 'head-moved',
      headCommit: '1234567fedcba',
      message: 'The head moved.',
    })
    await showPanel()
    const { user, menu } = await openMenu()

    await user.click(within(menu).getByRole('menuitem', { name: 'Merge when checks pass' }))

    expect(
      await screen.findByText(
        'New commits arrived (now at 1234567), so auto-merge was not turned on. Look at them on GitHub, then try again.',
      ),
    ).toBeVisible()
  })

  it('is not offered where the host cannot switch it', async () => {
    readAs({ actions: ['merge', 'close'] })
    await showPanel()

    const { menu } = await openMenu()

    expect(itemNames(menu)).toEqual(['Close pull request'])
  })
})
