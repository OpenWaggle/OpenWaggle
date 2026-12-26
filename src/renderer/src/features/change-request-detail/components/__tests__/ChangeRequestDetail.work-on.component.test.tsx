import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import {
  NOT_A_PROJECT_EXPLANATION,
  WATCH_CHECKS_FINISHED_EXPLANATION,
} from '../../model/detail-words'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerPage } from './action-row-fixtures'
import { CHECKS, PAGE_DETAIL, REQUEST_URL, RUNNING_CHECKS } from './detail-fixtures'

/* "Work on this" (story 44): the Session it starts or opens, and what the Host says with it. */

const KEY = `github:github.com/acme/tools#${String(PAGE_DETAIL.detail.number)}`

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  workOnChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  startChangeRequestWatch: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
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

const STARTED = {
  status: 'started',
  sessionId: 'session-9',
  projectPath: '/work/tools',
  branch: 'mk/glab-timeout',
  pushesToRequest: true,
} as const

function answerWith(page: ChangeRequestPageDetail, checks = CHECKS) {
  mocks.readChangeRequest.mockImplementation(answerPage(page, checks))
}

/** Waits for the checks list to answer: the Checks tab says its count once it has. */
async function checksRead() {
  await screen.findByRole('tab', { name: /^Checks, /u })
}

beforeEach(() => {
  vi.clearAllMocks()
  answerWith(pageWith())
  mocks.readChangeRequestLinkedSessions.mockResolvedValue({ requests: [] })
  useUIStore.getState().clearToast()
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

/** One Session links the request, not watching it. */
function linkSession() {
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
            onRequestBranch: false,
          },
        ],
      },
    ],
  })
}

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

  // Checked against `persistent: true` and `message: result.warning` in
  // use-change-request-work-on.ts.
  it('opens the Session it started and says once, over it, what went wrong after', async () => {
    const user = userEvent.setup()
    const warning =
      'The worktree could not move to mk/glab-timeout, so switch to it in the Session.'
    mocks.workOnChangeRequest.mockResolvedValue({ ...STARTED, warning })
    const { router } = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
    expect(useUIStore.getState().toastData).toEqual({
      message: warning,
      variant: 'error',
      persistent: true,
    })
    expect(screen.queryByText(warning)).toBeNull()
  })

  it('opens a Session started without a warning and shows no toast', async () => {
    const user = userEvent.setup()
    mocks.workOnChangeRequest.mockResolvedValue(STARTED)
    const { router } = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/session-9'))
    expect(useUIStore.getState().toastData).toBeNull()
  })

  // Checked against `onNotice(result.message)` in use-change-request-work-on.ts.
  it('reads a busy repository as what to do, and opens nothing', async () => {
    const user = userEvent.setup()
    const message = 'Another OpenWaggle window is using this repository. Try again in a moment.'
    mocks.workOnChangeRequest.mockResolvedValue({
      status: 'refused',
      reason: 'repository-busy',
      message,
    })
    const { router } = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Work on this' }))

    expect(await screen.findByText(message)).toBeVisible()
    expect(router.state.location.pathname).toBe('/pages/pull-requests')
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

  // Checked against `!checks.checks.some(… 'pending')` in watch-checks.ts: a host's rollup says
  // failing while other checks still run, and the Host keeps that watch to report the rest.
  it('offers the linked Session first, then Work on this, and watches on that Session', async () => {
    const user = userEvent.setup()
    // One check failed and one still runs: a watch has something to wait for.
    answerWith(
      pageWith({ detail: { ...pageWith().detail, checksState: 'failing' } }),
      RUNNING_CHECKS,
    )
    linkSession()
    mocks.startChangeRequestWatch.mockResolvedValue({ status: 'started' })
    await renderDetail()
    await checksRead()

    const open = await screen.findByRole('button', { name: 'Open Session' })
    const work = screen.getByRole('button', { name: 'Work on this' })
    expect(open.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const watch = screen.getByRole('button', { name: 'Watch' })
    // Checked against the `aria-pressed:` colours in DetailWorkOn.tsx: as plain classes, the
    // secondary Button's `text-text-secondary` won and Watching looked like Watch.
    expect(watch).toHaveClass('aria-pressed:text-accent', 'aria-pressed:border-accent/40')
    await user.click(watch)

    expect(mocks.startChangeRequestWatch).toHaveBeenCalledWith(
      'session-3',
      { url: REQUEST_URL },
      'checks',
    )
  })

  // Checked against `aria-describedby={notProject ? reasonId : undefined}`, `OFF_CONTROL_CLASS`
  // and `onExplain(NOT_A_PROJECT_EXPLANATION)` in DetailWorkOn.tsx.
  it('keeps Work on this off for a repository that is no project here, and says why', async () => {
    answerWith(pageWith({ projectPath: null }))
    const user = userEvent.setup()
    await renderDetail()

    const work = screen.getByRole('button', { name: 'Work on this' })
    expect(work).toHaveAttribute('aria-disabled', 'true')
    expect(work).toHaveAccessibleDescription(NOT_A_PROJECT_EXPLANATION)
    // The reason is an element of the page, not only the title, which reads unevenly.
    const reason = document.getElementById(work.getAttribute('aria-describedby') ?? '')
    expect(reason).toHaveTextContent(NOT_A_PROJECT_EXPLANATION)
    expect(work).toHaveClass('aria-disabled:cursor-default', 'aria-disabled:hover:bg-bg')
    work.focus()
    await user.keyboard('{Enter}')

    expect(mocks.workOnChangeRequest).not.toHaveBeenCalled()
    const note = within(screen.getByRole('banner')).getByRole('alert')
    expect(note).toHaveTextContent(NOT_A_PROJECT_EXPLANATION)
    expect(note.firstElementChild).not.toHaveClass('text-error-text')
  })

  it('offers no Work on this on a merged request, which the Host would refuse', async () => {
    answerWith(pageWith({ detail: { ...pageWith().detail, state: 'merged' } }))
    await renderDetail()
    expect(screen.queryByRole('button', { name: 'Work on this' })).toBeNull()
    expect(screen.getByText('GitHub')).not.toHaveClass('@max-xl/header:hidden')
  })

  // Checked against `off` (`headChecksFinished`, given the list LoadedDetail reads) and its
  // `onExplain` in use-watch-toggle.ts, and the Watch button's `aria-describedby` in
  // DetailWorkOn.tsx: once every check of the head had finished, the Host ended a new watch on its
  // first read, and Watch flicked to Watching and back unexplained.
  it('keeps Watch off once the checks have finished, and says why rather than starting a watch', async () => {
    // A failing rollup, and every check of the head finished.
    answerWith(pageWith({ detail: { ...pageWith().detail, checksState: 'failing' } }), CHECKS)
    linkSession()
    const user = userEvent.setup()
    await renderDetail()
    await checksRead()

    const watch = await screen.findByRole('button', { name: 'Watch' })
    expect(watch).toHaveAttribute('aria-disabled', 'true')
    expect(watch).toHaveAccessibleDescription(WATCH_CHECKS_FINISHED_EXPLANATION)
    // An element of the page says it, not only the title, which reads unevenly.
    expect(document.getElementById(watch.getAttribute('aria-describedby') ?? '')).toHaveTextContent(
      WATCH_CHECKS_FINISHED_EXPLANATION,
    )
    expect(watch).toHaveClass('aria-disabled:cursor-default')
    await user.click(watch)

    expect(mocks.startChangeRequestWatch).not.toHaveBeenCalled()
    const note = within(screen.getByRole('banner')).getByRole('alert')
    expect(note).toHaveTextContent(WATCH_CHECKS_FINISHED_EXPLANATION)
  })
})
