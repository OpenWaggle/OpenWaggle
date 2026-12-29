import { SessionId } from '@shared/types/brand'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { SessionSummary } from '@shared/types/session'
import type { SessionQueryRequest } from '@shared/types/session-query'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
  querySessionControl: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    linkChangeRequest: mocks.linkChangeRequest,
    unlinkChangeRequest: mocks.unlinkChangeRequest,
    querySessionControl: mocks.querySessionControl,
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

/**
 * The Host's `sessions:query` list, as the catalog answers it: one project, not archived, newest
 * first, the title holding the search text, `limit` at a time behind an offset cursor.
 */
function answerHostList(sessions: readonly SessionSummary[]) {
  mocks.querySessionControl.mockImplementation(async (request: SessionQueryRequest) => {
    const query = request.query
    if (query.operation !== 'list') throw new Error(`unexpected ${query.operation}`)
    const text = (query.searchText ?? '').toLowerCase()
    const rows = sessions
      .filter(
        (session) =>
          session.projectPath === query.projectPath &&
          session.archived !== true &&
          session.title.toLowerCase().includes(text),
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)
    const start = Number(query.cursor ?? '0')
    const end = start + query.limit
    return {
      contractVersion: 2,
      requestId: request.requestId,
      outcome: {
        operation: 'list',
        sessions: rows.slice(start, end).map((session) => ({
          sessionId: String(session.id),
          title: session.title,
          projectPath: session.projectPath ?? null,
          archived: session.archived ?? false,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          lineageRole: 'independent',
          directWorkerCount: 0,
        })),
        ...(end < rows.length ? { nextCursor: String(end) } : {}),
      },
    }
  })
}

/** Sessions enough for more than one page, the newest first: `Session 1` is the newest. */
function manySessions(count: number) {
  return Array.from({ length: count }, (_, index) =>
    session(`s-${String(index + 1)}`, `Session ${String(index + 1)}`, 1_000 - index),
  )
}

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
  answerHostList(SESSIONS)
  mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedToMid())
  mocks.linkChangeRequest.mockResolvedValue({ status: 'linked' })
  mocks.unlinkChangeRequest.mockResolvedValue({ status: 'unlinked' })
})

async function openPicker(options: { readonly waitForLinked?: boolean } = {}) {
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
  if (options.waitForLinked !== false) {
    await within(picker).findByRole('button', { name: / Unlink$/u })
  }
  return { user, picker }
}

function rowNames(picker: HTMLElement) {
  return within(picker)
    .getAllByRole('button')
    .map((row) => row.textContent)
}

describe('Link to session… on the Pull requests page', () => {
  // Failed before `SessionLinkPicker`: the page's detail could not link a request to a Session.
  it("lists the project's Sessions newest first, with Unlink for the one that links it", async () => {
    const { picker } = await openPicker()

    expect(rowNames(picker)).toEqual([
      'Bound glab api calls Link',
      'Read the drain grace Unlink',
      'Tidy the glab runner Link',
    ])
    expect(within(picker).getByRole('textbox', { name: 'Search Sessions' })).toHaveFocus()
  })

  // Failed against the row's \`aria-label\` ("Link to “Bound glab api calls”"): a name that
  // does not hold the row's visible text, so speaking what one sees does not press it.
  it('names each row by its visible text (label in name)', async () => {
    const { picker } = await openPicker()

    for (const row of within(picker).getAllByRole('button')) {
      expect(row).not.toHaveAttribute('aria-label')
      expect(within(picker).getByRole('button', { name: row.textContent ?? '' })).toBe(row)
    }
  })

  it('narrows the list to what the Host matches for the typed text', async () => {
    const { user, picker } = await openPicker()

    await user.keyboard('GLAB')

    await waitFor(() =>
      expect(rowNames(picker)).toEqual(['Bound glab api calls Link', 'Tidy the glab runner Link']),
    )
    await user.keyboard('{Control>}a{/Control}nothing')
    expect(await within(picker).findByText('No Session matches “nothing”.')).toBeVisible()
  })

  it('links a Session as the person, and unlinks the one that links it', async () => {
    const { user, picker } = await openPicker()

    await user.click(within(picker).getByRole('button', { name: 'Bound glab api calls Link' }))
    await user.click(within(picker).getByRole('button', { name: 'Read the drain grace Unlink' }))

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

    await user.click(within(picker).getByRole('button', { name: 'Bound glab api calls Link' }))

    expect(await within(picker).findByRole('alert')).toHaveTextContent(
      'This Session links 50 requests already.',
    )
  })

  it('moves between the search and the rows with the arrow keys, and Escape returns to ⋯', async () => {
    const { user, picker } = await openPicker()

    await user.keyboard('{ArrowDown}')
    expect(within(picker).getByRole('button', { name: 'Bound glab api calls Link' })).toHaveFocus()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: MENU })).toHaveFocus()
  })

  // Failed before `useSessionLinkPages`: the picker read `useSessions().sessions`, the catalog
  // pages the window had loaded, so an older Session was never offered and the empty state lied.
  it('offers every Session of the project a page at a time, with Load more sessions', async () => {
    answerHostList(manySessions(55))
    const { user, picker } = await openPicker()

    const rows = () => within(picker).getAllByRole('button', { name: /^Session \d+ Link$/u })
    expect(rows()).toHaveLength(50)
    expect(within(picker).queryByText('This project has no Sessions yet.')).toBeNull()
    expect(mocks.querySessionControl).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { operation: 'list', archived: false, projectPath: PROJECT, limit: 50 },
      }),
    )

    await user.click(within(picker).getByRole('button', { name: 'Load more sessions' }))

    await waitFor(() => expect(rows()).toHaveLength(55))
    expect(within(picker).queryByRole('button', { name: 'Load more sessions' })).toBeNull()
    // Focus goes to the first Session the page added, as the Load more row is gone.
    expect(within(picker).getByRole('button', { name: 'Session 51 Link' })).toHaveFocus()
    expect(mocks.querySessionControl.mock.calls.map(([request]) => request.query.cursor)).toContain(
      '50',
    )
  })

  it('searches through the Host, so a Session past the first page is found', async () => {
    answerHostList([...manySessions(60), session('s-ancient', 'Ancient spike', 1)])
    const { user, picker } = await openPicker()
    expect(within(picker).queryByRole('button', { name: 'Ancient spike Link' })).toBeNull()

    await user.keyboard('ancient')

    expect(await within(picker).findByRole('button', { name: 'Ancient spike Link' })).toBeVisible()
    expect(mocks.querySessionControl).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ searchText: 'ancient' }) }),
    )
  })

  it('says the project has no Sessions only once the Host has none', async () => {
    answerHostList([])
    mocks.readChangeRequestLinkedSessions.mockResolvedValue({ requests: [] })
    const { picker } = await openPicker({ waitForLinked: false })

    expect(await within(picker).findByText('This project has no Sessions yet.')).toBeVisible()
    expect(within(picker).queryByRole('button', { name: 'Load more sessions' })).toBeNull()
  })

  it('says so when the Host cannot list them, and tries again', async () => {
    mocks.querySessionControl.mockRejectedValueOnce(new Error('Host gone'))
    const { user, picker } = await openPicker({ waitForLinked: false })

    expect(await within(picker).findByRole('alert')).toHaveTextContent(
      'OpenWaggle could not read this project’s Sessions.',
    )
    expect(within(picker).queryByText('This project has no Sessions yet.')).toBeNull()
    await user.click(within(picker).getByRole('button', { name: 'Try again' }))

    expect(
      await within(picker).findByRole('button', { name: 'Bound glab api calls Link' }),
    ).toBeVisible()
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
