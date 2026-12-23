import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import type {
  ParallelWaggleGroupStatus,
  ParallelWaggleGroupSummary,
  ParallelWaggleMember,
} from '@shared/types/parallel-waggle'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { Sidebar } from '../Sidebar'
import { ALPHA, CONTAINS, QUIET, resetSearchStores, STARTS } from './Sidebar.search.test-utils'

const { navigateMock, routerState, listGroups } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  routerState: { pathname: '/' },
  listGroups: vi.fn<() => Promise<ParallelWaggleGroupSummary[]>>(async () => []),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: routerState.pathname, search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: routerState.pathname } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    ...(await import('./Sidebar.search.test-utils')).searchHostApi(),
    listParallelWaggleGroups: listGroups,
    listSessions: async () => [],
  }),
}))

const GROUP_ID = ParallelWaggleGroupId('group-1')

const qa = (name: string) => [...document.querySelectorAll(`[data-qa="${name}"]`)]

function member(
  id: string,
  session: typeof QUIET,
  model: string,
  role: ParallelWaggleMember['role'],
  state: ParallelWaggleMember['state'] = 'done',
) {
  return fromPartial<ParallelWaggleMember>({
    id: ParallelWaggleMemberId(id),
    sessionId: SessionId(String(session.id)),
    model: SupportedModelId(model),
    role,
    state,
    index: 0,
    startedAt: Date.now() - 4 * 60_000,
  })
}

function group(status: ParallelWaggleGroupStatus, members: ParallelWaggleMember[]) {
  return fromPartial<ParallelWaggleGroupSummary>({
    id: GROUP_ID,
    title: 'Retry failed uploads',
    projectPath: ALPHA,
    status,
    createdAt: Date.now() - 5 * 60_000,
    updatedAt: Date.now(),
    members,
  })
}

const FUSED = member('fusion-1', CONTAINS, 'openai/gpt-5', 'fusion')
const ATTEMPT_OPUS = member('a1', QUIET, 'anthropic/claude-opus-4', 'attempt')
// Attempts are listed by their own order, so one that began first comes first.
const MEMBERS = [FUSED, ATTEMPT_OPUS, member('a2', STARTS, 'google/gemini-3', 'attempt', 'running')]

async function renderSidebar(status: ParallelWaggleGroupStatus = 'running') {
  listGroups.mockResolvedValue([group(status, MEMBERS)])
  render(<Sidebar />)
  return screen.findByRole('button', { name: /^Retry failed uploads, Parallel Waggle/ })
}

beforeEach(() => {
  resetSearchStores()
  navigateMock.mockReset()
  routerState.pathname = '/'
  listGroups.mockReset()
})

describe('the sidebar row of a Parallel Waggle group (ADR 0100)', () => {
  it('is one collapsed row and leaves its members out of the project as rows of their own', async () => {
    await renderSidebar()

    expect(qa('sidebar-parallel-waggle-group')).toHaveLength(1)
    for (const listed of [QUIET, CONTAINS, STARTS]) {
      expect(document.querySelector(`[data-session-id="${String(listed.id)}"]`)).toBeNull()
    }
    expect(qa('sidebar-parallel-waggle-member')).toHaveLength(0)
    // A Session that is in no group still has its row.
    expect(screen.getByText('Run an audit')).toBeInTheDocument()
  })

  it('counts the group once in its project, like the one row it is', async () => {
    await renderSidebar()

    // The three members have no row of their own, so the group is the project's only row.
    const counts = qa('sidebar-project-count').map((count) => count.textContent)
    expect(counts).toContain('1')
    expect(counts).not.toContain('3')
  })

  it.each([
    ['needs-you', 'Needs you'],
    ['running', 'Running'],
    ['done', 'Done'],
    ['failed', 'Failed'],
  ] as const)('rolls its status up as %s', async (status, label) => {
    const row = await renderSidebar(status)

    expect(row).toHaveAccessibleName(`Retry failed uploads, Parallel Waggle, ${label}`)
    expect(screen.getByRole('img', { name: `Parallel Waggle: ${label}` })).toBeInTheDocument()
  })

  it('lists the Fusion first, then the Attempts, when expanded', async () => {
    await renderSidebar()

    fireEvent.click(screen.getByRole('button', { name: 'Expand Retry failed uploads' }))

    const members = screen.getByRole('list', { name: 'Retry failed uploads members' })
    const labels = within(members)
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(labels).toHaveLength(3)
    expect(labels[0]).toMatch(/^Fused · /)
    expect(labels[1]).toMatch(/^Claude Opus 4/)
    expect(labels[2]).toMatch(/^Gemini 3/)
    expect(screen.getByRole('button', { name: 'Collapse Retry failed uploads' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('opens the Overview from the row and a member Session from a member row', async () => {
    const row = await renderSidebar()

    fireEvent.click(row)
    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/parallel-waggle/$groupId', params: { groupId: GROUP_ID } }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Expand Retry failed uploads' }))
    // The Attempt of the Opus member, after the Fusion above it.
    fireEvent.click(
      within(screen.getByRole('list', { name: /members/ })).getByRole('button', {
        name: /^Claude Opus 4/,
      }),
    )
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '/sessions/$sessionId',
          params: { sessionId: String(QUIET.id) },
        }),
      ),
    )
  })

  it('opens by itself while one of its members is the open Session', async () => {
    useChatStore.setState({ activeSessionId: QUIET.id })
    await renderSidebar()

    const open = qa('sidebar-parallel-waggle-member')
    expect(open).toHaveLength(3)
    expect(open.find((row) => row.getAttribute('aria-current') === 'true')).toHaveTextContent(
      'Claude Opus 4',
    )
  })

  it('marks the row of the Overview that is open', async () => {
    routerState.pathname = `/parallel-waggle/${String(GROUP_ID)}`
    const row = await renderSidebar()

    expect(row).toHaveAttribute('aria-current', 'page')
  })
})
