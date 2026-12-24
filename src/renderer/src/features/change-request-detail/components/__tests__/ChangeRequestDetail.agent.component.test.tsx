import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

/* Stories 30 and 33: "Ask the agent" on a review comment, and "Open in Changes". */

const KEY = `github:github.com/acme/tools#${String(PAGE_DETAIL.detail.number)}`
const SESSION = 'session-3'

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  readChangeRequestLinkedSessions: vi.fn(),
  listLinkedChangeRequests: vi.fn(),
  prepareAttachmentFromText: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    listLinkedChangeRequests: mocks.listLinkedChangeRequests,
    prepareAttachmentFromText: mocks.prepareAttachmentFromText,
  }),
}))

vi.mock('@/shared/ui/DiffBlock', () => ({
  DiffBlock: ({ patch }: { readonly patch: string }) => <pre>{patch}</pre>,
}))

function linkedSession() {
  return {
    requests: [
      {
        key: KEY,
        sessions: [
          {
            sessionId: SESSION,
            title: 'Fix the glab timeout',
            projectPath: '/work/tools',
            watching: false,
            archived: false,
          },
        ],
      },
    ],
  }
}

function linkFrom(source: 'branch' | 'person') {
  return [{ sessionId: SESSION, key: KEY, source, linkedAt: 1, snapshot: null }]
}

beforeEach(() => {
  vi.clearAllMocks()
  useComposerStore.setState(useComposerStore.getInitialState())
  mocks.readChangeRequest.mockImplementation(answerSection)
  mocks.readChangeRequestLinkedSessions.mockResolvedValue(linkedSession())
  mocks.listLinkedChangeRequests.mockResolvedValue(linkFrom('person'))
  mocks.prepareAttachmentFromText.mockImplementation(
    async (text: string, _operationId: string, name: string) => ({
      id: 'attachment-1',
      kind: 'text',
      origin: 'auto-paste-text',
      name,
      path: `/tmp/${name}`,
      mimeType: 'text/markdown',
      sizeBytes: text.length,
      extractedText: text,
    }),
  )
})

async function renderOn(tab: string) {
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    `/pages/pull-requests?tab=${tab}`,
  )
  await screen.findByRole('heading', { name: /Host: bound glab api calls/u })
  return view
}

describe('ChangeRequestDetail ask the agent', () => {
  it("adds a review comment with its lines to the linked Session's Composer", async () => {
    const user = userEvent.setup()
    const { router } = await renderOn('conversation')
    // The Session's Composer shows once the Session opens; here it already does.
    useComposerStore.setState({
      activeDraftContextKey: `project:/work/tools:session:${SESSION}:main`,
    })
    const panel = screen.getByRole('tabpanel')

    await user.click(await within(panel).findByRole('button', { name: 'Ask the agent' }))

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    expect(router.state.location.pathname).toBe(`/sessions/${SESSION}`)
    const [text, , name] = mocks.prepareAttachmentFromText.mock.calls[0] ?? []
    expect(name).toBe('review-comment-cli-runner.ts-L41.md')
    expect(text).toContain(`@arivera left this review comment on ${REQUEST_URL}.`)
    expect(text).toContain('<review_comment filePath="src/cli-runner.ts" startLine="41"')
    expect(text).toContain('Does the drain grace still apply here?')
    expect(text).toContain('+  if (result.timedOut) return timedOut(args)')
  })

  it("says so beside the button when the Session's Composer does not take it", async () => {
    const user = userEvent.setup()
    mocks.prepareAttachmentFromText.mockRejectedValue(new Error('The attachment is too large.'))
    await renderOn('conversation')
    useComposerStore.setState({ activeDraftContextKey: `session:${SESSION}:pending` })

    await user.click(await screen.findByRole('button', { name: 'Ask the agent' }))

    expect(await screen.findByText('The attachment is too large.')).toHaveAttribute('role', 'alert')
  })

  it('offers nothing when no Session links the request', async () => {
    mocks.readChangeRequestLinkedSessions.mockResolvedValue({ requests: [] })
    await renderOn('conversation')

    expect(await screen.findByText('Does the drain grace still apply here?')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Ask the agent' })).toBeNull()
  })
})

describe('ChangeRequestDetail open in Changes', () => {
  it("opens the Session's Changes panel when it linked the request from its branch", async () => {
    const user = userEvent.setup()
    mocks.listLinkedChangeRequests.mockResolvedValue(linkFrom('branch'))
    const { router } = await renderOn('code')

    await user.click(await screen.findByRole('button', { name: 'Open in Changes' }))

    expect(router.state.location.pathname).toBe(`/sessions/${SESSION}`)
    expect(router.state.location.search).toEqual({ panel: 'diff' })
  })

  it('is absent when the Session linked the request some other way', async () => {
    await renderOn('code')

    expect(await screen.findByRole('button', { name: 'Open Session' })).toBeVisible()
    await waitFor(() => expect(mocks.listLinkedChangeRequests).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Open in Changes' })).toBeNull()
  })
})
