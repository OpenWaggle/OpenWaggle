import { WorkingPath } from '@shared/types/brand'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import { WRITABLE_ACTIVITY } from './conversation-write-fixtures'
import { answerReads, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

/* Story 30: "Ask the agent" on a review comment, in the inspector of the Session it goes to. */

const prepare = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', async () => ({
  api: {
    ...(await import('./inspector-fixtures')).inspectorApi,
    prepareAttachmentFromText: prepare,
  },
}))

beforeEach(() => {
  resetInspectorApi()
  answerReads({ conversation: { ok: true, value: WRITABLE_ACTIVITY } })
  useComposerStore.setState(useComposerStore.getInitialState())
  prepare.mockReset().mockImplementation(async (text: string, _id: string, name: string) => ({
    id: 'attachment-1',
    kind: 'text',
    origin: 'auto-paste-text',
    name,
    path: `/tmp/${name}`,
    mimeType: 'text/markdown',
    sizeBytes: text.length,
    extractedText: text,
  }))
})

async function showConversation() {
  const user = userEvent.setup()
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
  await user.click(await screen.findByRole('tab', { name: /Conversation/u }))
  return { user, panel: await screen.findByRole('tabpanel') }
}

describe('Ask the agent in the inspector', () => {
  // Failed before `InspectorConversation`: the inspector's comments had no "Ask the agent".
  it("adds a review comment to this Session's Composer as context, and sends nothing", async () => {
    const { user, panel } = await showConversation()
    useComposerStore.setState({
      activeDraftContextKey: 'project:/repo:session:session-a:main',
    })

    const ask = await within(panel).findByRole('button', { name: 'Ask the agent' })
    expect(ask).toHaveAttribute('title', 'Add this comment to this Session as context')
    await user.click(ask)

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    const [text, , name] = prepare.mock.calls[0] ?? []
    expect(name).toBe('review-comment-stash.ts-L9.md')
    expect(text).toContain(`@mkoval left this review comment on ${REQUEST_URL}.`)
    expect(text).toContain('Is this stash kept?')
  })

  it('offers it on review comments only, not on the conversation’s own comments', async () => {
    const { panel } = await showConversation()

    await within(panel).findByText('Is this stash kept?')
    expect(within(panel).getAllByRole('button', { name: 'Ask the agent' })).toHaveLength(1)
  })
})
