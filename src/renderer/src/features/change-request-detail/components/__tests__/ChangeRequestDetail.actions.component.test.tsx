import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* The header's writes (stories 31, 32 and 44): merge, the lifecycle menu and "Work on this". */

const HEAD = PAGE_DETAIL.detail.headCommit ?? ''
const KEY = `github:github.com/acme/tools#${String(PAGE_DETAIL.detail.number)}`

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
  workOnChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  startChangeRequestWatch: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    workOnChangeRequest: mocks.workOnChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    startChangeRequestWatch: mocks.startChangeRequestWatch,
  }),
}))

/** The fixture request, open and mergeable, with what the host and the person may do. */
function pageWith(overrides: Partial<ChangeRequestPageDetail> = {}) {
  const page: ChangeRequestPageDetail = {
    ...PAGE_DETAIL,
    detail: {
      ...PAGE_DETAIL.detail,
      merge: { allowed: true, reason: null, methods: ['squash', 'merge'] },
      mergeability: 'mergeable',
      reviewDecision: 'approved',
      checksState: 'passing',
    },
    capabilities: {
      ...NO_CHANGE_REQUEST_CAPABILITIES,
      actions: ['merge', 'enable-auto-merge', 'draft', 'close'],
      mergeMethods: ['squash', 'merge'],
    },
    projectPath: '/work/tools',
    ...overrides,
  }
  return page
}

type SectionRequest = Parameters<typeof answerSection>[1]

function answerWith(page: ChangeRequestPageDetail) {
  mocks.readChangeRequest.mockImplementation((target: unknown, request: SectionRequest) =>
    request === 'detail'
      ? Promise.resolve({ section: 'detail', outcome: { ok: true, value: page } })
      : answerSection(target, request),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  answerWith(pageWith())
  mocks.readChangeRequestLinkedSessions.mockResolvedValue({ requests: [] })
  mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
})

async function renderDetail() {
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    '/pages/pull-requests',
  )
  await screen.findByRole('heading', { name: /Host: bound glab api calls/u })
  return view
}

describe('ChangeRequestDetail merge', () => {
  it('merges with the chosen method, pinned to the head the person saw', async () => {
    const user = userEvent.setup()
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Merge options' }))
    const menu = screen.getByRole('menu', { name: 'Merge options' })
    // It hangs from the whole split button, so it lines up under Merge, not under the chevron.
    const merge = screen.getByRole('button', { name: 'Squash and merge' })
    expect(menu.parentElement).toContainElement(merge)
    expect(within(menu).getByRole('menuitemradio', { name: 'Squash and merge' })).toBeChecked()
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Create a merge commit' }))
    await user.click(screen.getByRole('button', { name: 'Create a merge commit' }))

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'merge', method: 'merge', expectedHeadCommit: HEAD },
    )
  })

  // Checked against `New commits arrived${head}, so this was not merged.` in DetailActions.tsx.
  it('says new commits arrived, at which head, and where to look at them', async () => {
    const user = userEvent.setup()
    const moved = 'b'.repeat(40)
    await renderDetail()
    answerWith(pageWith({ detail: { ...pageWith().detail, headCommit: moved } }))
    mocks.writeChangeRequest.mockResolvedValue({
      status: 'head-moved',
      headCommit: moved,
      message: 'New commits arrived after you looked. Nothing was merged.',
    })

    await user.click(screen.getByRole('button', { name: 'Squash and merge' }))

    const alert = await screen.findByText(
      'New commits arrived (now at bbbbbbb), so this was not merged. Look at them in Commits or Code, then merge again.',
    )
    expect(alert.closest('[role="alert"]')).not.toBeNull()
  })

  it('turns auto-merge on from the menu with the same pin', async () => {
    const user = userEvent.setup()
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Merge options' }))
    await user.click(screen.getByRole('menuitem', { name: 'Merge when checks pass' }))

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'enable-auto-merge', method: 'squash', expectedHeadCommit: HEAD },
    )
  })

  it('offers no merge, lifecycle menu or watch where the host can do none of them', async () => {
    answerWith(pageWith({ capabilities: NO_CHANGE_REQUEST_CAPABILITIES }))
    await renderDetail()

    expect(screen.queryByRole('button', { name: 'Merge options' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /More actions/u })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Watch' })).not.toBeInTheDocument()
  })

  it('offers only the merge methods and actions the person may use', async () => {
    answerWith(
      pageWith({
        permissions: {
          actions: ['merge', 'close'],
          mergeMethods: ['merge'],
          edit: false,
          comment: true,
          resolveThreads: false,
          reviewVerdicts: [],
          requestReviewers: false,
          labels: false,
        },
      }),
    )
    const user = userEvent.setup()
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Merge options' }))
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
      'Create a merge commit',
    ])
    expect(screen.queryByRole('menuitem', { name: 'Merge when checks pass' })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Close pull request',
    ])
  })
})

describe('ChangeRequestDetail lifecycle', () => {
  it('writes the item chosen and shows a refusal under the actions', async () => {
    const user = userEvent.setup()
    mocks.writeChangeRequest.mockResolvedValue({
      status: 'refused',
      code: 'forbidden',
      message: 'Only maintainers can convert this pull request to a draft.',
    })
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Convert to draft',
      'Close pull request',
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Convert to draft' }))

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith({ url: REQUEST_URL }, { action: 'draft' })
    expect(
      await screen.findByText('Only maintainers can convert this pull request to a draft.'),
    ).toBeInTheDocument()
  })
})

describe('ChangeRequestDetail confirmed writes', () => {
  // The desktop app confirms merge, close and delete-branch natively; the hidden QA app blocks
  // that dialog, so these paths are checked here.
  it('closes the request, and says nothing when the person cancels the confirmation', async () => {
    const user = userEvent.setup()
    mocks.writeChangeRequest.mockResolvedValue({ status: 'cancelled', message: 'Not closed.' })
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    await user.click(screen.getByRole('menuitem', { name: 'Close pull request' }))

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith({ url: REQUEST_URL }, { action: 'close' })
    await waitFor(() => expect(screen.queryByText('Not closed.')).toBeNull())
  })

  it('deletes the branch of a merged request', async () => {
    const user = userEvent.setup()
    answerWith(
      pageWith({
        detail: { ...pageWith().detail, state: 'merged' },
        capabilities: { ...pageWith().capabilities, actions: ['delete-branch', 'close'] },
      }),
    )
    await renderDetail()

    expect(screen.queryByRole('button', { name: 'Merge options' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Delete branch',
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Delete branch' }))

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'delete-branch' },
    )
  })

  it('says why a merge failed beside the actions', async () => {
    const user = userEvent.setup()
    mocks.writeChangeRequest.mockResolvedValue({
      status: 'failed',
      code: 'unknown',
      message: 'GitHub did not answer.',
    })
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Squash and merge' }))

    expect(await screen.findByText('GitHub did not answer.')).toBeVisible()
  })
})

describe('ChangeRequestDetail work on this', () => {
  it('opens the Session it started', async () => {
    const user = userEvent.setup()
    mocks.workOnChangeRequest.mockResolvedValue({
      status: 'started',
      sessionId: 'session-9',
      projectPath: '/work/tools',
      branch: 'mk/glab-timeout',
      pushesToRequest: true,
    })
    const { router } = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    expect(mocks.workOnChangeRequest).toHaveBeenCalledWith({ url: REQUEST_URL })
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
  })

  it('reads a refusal as what to do', async () => {
    const user = userEvent.setup()
    mocks.workOnChangeRequest.mockResolvedValue({
      status: 'refused',
      reason: 'branch-checked-out',
      message: 'mk/glab-timeout is checked out in /work/tools. Switch it away, then try again.',
    })
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    expect(
      await screen.findByText(
        'mk/glab-timeout is checked out in /work/tools. Switch it away, then try again.',
      ),
    ).toBeInTheDocument()
  })

  it('offers the linked Session first, then Work on this, and watches on that Session', async () => {
    const user = userEvent.setup()
    mocks.readChangeRequestLinkedSessions.mockResolvedValue({
      requests: [
        {
          key: KEY,
          sessions: [
            {
              sessionId: 'session-3',
              title: 'Fix the glab timeout',
              projectPath: '/work/tools',
              watching: false,
              archived: false,
            },
          ],
        },
      ],
    })
    mocks.startChangeRequestWatch.mockResolvedValue({ status: 'started' })
    await renderDetail()

    const open = await screen.findByRole('button', { name: 'Open Session' })
    const work = screen.getByRole('button', { name: 'Work on this' })
    expect(open.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Watch' }))

    expect(mocks.startChangeRequestWatch).toHaveBeenCalledWith(
      'session-3',
      { url: REQUEST_URL },
      'checks',
    )
  })

  it('keeps Work on this off for a repository that is no project here', async () => {
    answerWith(pageWith({ projectPath: null }))
    const user = userEvent.setup()
    await renderDetail()

    const work = screen.getByRole('button', { name: 'Work on this' })
    expect(work).toHaveAttribute('aria-disabled', 'true')
    await user.click(work)
    expect(mocks.workOnChangeRequest).not.toHaveBeenCalled()
  })

  it('offers no Work on this on a merged request, which the Host would refuse', async () => {
    answerWith(pageWith({ detail: { ...pageWith().detail, state: 'merged' } }))
    await renderDetail()
    expect(screen.queryByRole('button', { name: 'Work on this' })).toBeNull()
    expect(screen.getByText('GitHub')).not.toHaveClass('@max-xl/header:hidden')
  })
})
