import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { InlineReviewThread } from '../InlineReviewThread'

function makeComment(id: string, login: string, body: string) {
  return {
    id,
    kind: 'review-comment',
    author: { login },
    body,
    createdAt: '2026-04-01T10:00:00Z',
    editedAt: null,
    url: null,
  } satisfies ChangeRequestComment
}

function makeThread(comments: readonly ChangeRequestComment[]) {
  return {
    id: 'thread-1',
    path: 'src/app.ts',
    line: 14,
    side: 'right',
    resolved: false,
    outdated: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    comments,
  } satisfies ChangeRequestReviewThread
}

async function submitSequentialReply(body: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
  fireEvent.change(screen.getByLabelText('Reply to review comment'), {
    target: { value: body },
  })
  const [submitButton] = screen.getAllByRole('button', { name: 'Reply' })
  expect(submitButton).toBeDefined()
  if (submitButton !== undefined) fireEvent.click(submitButton)
  await waitFor(() => expect(screen.getByText(body)).toBeInTheDocument())
}

describe('InlineReviewThread', () => {
  it('allows sending more than one sequential reply to an existing review comment thread', async () => {
    const initial = makeThread([
      makeComment('c-1', 'alice', 'Can we guard against empty arrays here?'),
    ])
    const submittedBodies: string[] = []

    function Harness() {
      const [thread, setThread] = useState(initial)
      return (
        <InlineReviewThread
          thread={thread}
          canReply
          canResolve
          onReply={async (_threadId, body) => {
            submittedBodies.push(body)
            setThread((current) => ({
              ...current,
              comments: [
                ...current.comments,
                makeComment(`c-${String(current.comments.length + 1)}`, 'me', body),
              ],
            }))
            return { ok: true }
          }}
        />
      )
    }

    render(<Harness />)

    // Three sequential replies on the same existing thread — Reply must remain available!
    await submitSequentialReply('Good catch, adding the length check.')
    await submitSequentialReply('Also added a regression test in the follow-up commit.')
    await submitSequentialReply('Ready for another pass.')
    expect(submittedBodies).toEqual([
      'Good catch, adding the length check.',
      'Also added a regression test in the follow-up commit.',
      'Ready for another pass.',
    ])
  })

  it('dispatches Send to agent and toggles Resolve / Reopen', async () => {
    const onAskAgent = vi.fn()
    const onToggleResolve = vi.fn().mockResolvedValue({ ok: true })
    const thread = makeThread([makeComment('c-1', 'reviewer', 'Extract this helper.')])

    render(
      <InlineReviewThread
        thread={thread}
        canReply
        canResolve
        onAskAgent={onAskAgent}
        onToggleResolve={onToggleResolve}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Send to agent' }))
    expect(onAskAgent).toHaveBeenCalledWith(thread)

    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(onToggleResolve).toHaveBeenCalledWith('thread-1', true))
  })
})
