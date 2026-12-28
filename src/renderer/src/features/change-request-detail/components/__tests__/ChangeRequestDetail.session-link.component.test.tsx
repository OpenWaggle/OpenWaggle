import { SessionId } from '@shared/types/brand'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { SessionSummary } from '@shared/types/session'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* Story 21: "Link to session…" on the Pull requests page, a picker of the project's Sessions. */

const PROJECT = '/work/tools'
const KEY = `github:github.com/acme/tools#${String(PAGE_DETAIL.detail.number)}`
const MENU = 'More actions for this pull request'

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  linkChangeRequest: vi.fn(),
  unlinkChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    linkChangeRequest: mocks.linkChangeRequest,
    unlinkChangeRequest: mocks.unlinkChangeRequest,
  }),
}))

function session(
  id: string,
  title: string,
  updatedAt: number,
  extra: Partial<SessionSummary> = {},
) {
  const value: SessionSummary = {
    id: SessionId(id),
    title,
    projectPath: PROJECT,
    createdAt: 1,
    updatedAt,
    ...extra,
  }
  return value
}

const SESSIONS = [
  session('s-old', 'Tidy the glab runner', 10),
  session('s-new', 'Bound glab api calls', 30),
  session('s-mid', 'Read the drain grace', 20),
  session('s-archived', 'Old spike', 40, { archived: true }),
  session('s-other', 'Another project', 50, { projectPath: '/work/other' }),
]

function answerDetail(projectPath: string | null) {
  const page: ChangeRequestPageDetail = { ...PAGE_DETAIL, projectPath }
  mocks.readChangeRequest.mockImplementation(
    (target: unknown, request: Parameters<typeof answerSection>[1]) =>
      request === 'detail'
        ? Promise.resolve({ section: 'detail', outcome: { ok: true, value: page } })
        : answerSection(target, request),
  )
}

/** `s-mid` links the request already. */
function linkedToMid() {
  return {
    requests: [
      {
        key: KEY,
        sessions: [
          {
            sessionId: 's-mid',
            title: 'Read the drain grace',
            projectPath: PROJECT,
            watching: false,
            archived: false,
            onRequestBranch: false,
          },
        ],
      },
    ],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  answerDetail(PROJECT)
  useSessionStore.setState({ sessions: SESSIONS })
  mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedToMid())
  mocks.linkChangeRequest.mockResolvedValue({ status: 'linked' })
  mocks.unlinkChangeRequest.mockResolvedValue({ status: 'unlinked' })
})

async function openPicker() {
  const user = userEvent.setup()
  await renderInMemoryRouter(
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
  await user.click(screen.getByRole('button', { name: MENU }))
  await user.click(screen.getByRole('menuitem', { name: 'Link to session…' }))
  const picker = await screen.findByRole('dialog', { name: 'Link to a Session' })
  // The row of the Session that links the request shows once that read answers.
  await within(picker).findByRole('button', { name: 'Unlink from “Read the drain grace”' })
  return { user, picker }
}

function rowNames(picker: HTMLElement) {
  return within(picker)
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label'))
}

describe('Link to session… on the Pull requests page', () => {
  // Failed before `SessionLinkPicker`: the page's detail could not link a request to a Session.
  it("lists the project's Sessions newest first, with Unlink for the one that links it", async () => {
    const { picker } = await openPicker()

    expect(rowNames(picker)).toEqual([
      'Link to “Bound glab api calls”',
      'Unlink from “Read the drain grace”',
      'Link to “Tidy the glab runner”',
    ])
    expect(within(picker).getByRole('textbox', { name: 'Search Sessions' })).toHaveFocus()
  })

  it('narrows the list to the titles that hold what was typed', async () => {
    const { user, picker } = await openPicker()

    await user.keyboard('GLAB')

    expect(rowNames(picker)).toEqual([
      'Link to “Bound glab api calls”',
      'Link to “Tidy the glab runner”',
    ])
    await user.keyboard('{Control>}a{/Control}nothing')
    expect(within(picker).getByText('No Session matches “nothing”.')).toBeVisible()
  })

  it('links a Session as the person, and unlinks the one that links it', async () => {
    const { user, picker } = await openPicker()

    await user.click(within(picker).getByRole('button', { name: 'Link to “Bound glab api calls”' }))
    await user.click(
      within(picker).getByRole('button', { name: 'Unlink from “Read the drain grace”' }),
    )

    await waitFor(() =>
      expect(mocks.linkChangeRequest).toHaveBeenCalledWith(SessionId('s-new'), {
        url: REQUEST_URL,
      }),
    )
    await waitFor(() =>
      expect(mocks.unlinkChangeRequest).toHaveBeenCalledWith(SessionId('s-mid'), {
        url: REQUEST_URL,
      }),
    )
  })

  it('says why in the picker when the Host refuses the link', async () => {
    mocks.linkChangeRequest.mockResolvedValue({
      status: 'refused',
      reason: 'limit-reached',
      message: 'This Session links 50 requests already.',
    })
    const { user, picker } = await openPicker()

    await user.click(within(picker).getByRole('button', { name: 'Link to “Bound glab api calls”' }))

    expect(await within(picker).findByRole('alert')).toHaveTextContent(
      'This Session links 50 requests already.',
    )
  })

  it('moves between the search and the rows with the arrow keys, and Escape returns to ⋯', async () => {
    const { user, picker } = await openPicker()

    await user.keyboard('{ArrowDown}')
    expect(
      within(picker).getByRole('button', { name: 'Link to “Bound glab api calls”' }),
    ).toHaveFocus()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: MENU })).toHaveFocus()
  })

  it('is not offered where the repository is no project here', async () => {
    answerDetail(null)
    const user = userEvent.setup()
    await renderInMemoryRouter(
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

    const menu = screen.queryByRole('button', { name: MENU })
    if (menu !== null) await user.click(menu)
    expect(screen.queryByRole('menuitem', { name: 'Link to session…' })).toBeNull()
  })
})
