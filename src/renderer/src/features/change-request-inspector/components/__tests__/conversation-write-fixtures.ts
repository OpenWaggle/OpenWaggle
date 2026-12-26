import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import type { InspectorContext } from '../inspector-links'

/*
 * A conversation the person can write to: their own comment with a reaction, someone else's, and
 * an open thread they may reply to and resolve. Imports nothing that reaches the IPC module.
 */

export const CONTEXT: InspectorContext = {
  ownerKey: 'session-a',
  provider: 'github',
  terminal: null,
  onRecheck: () => undefined,
}

export const ALL_WRITES = {
  comment: true,
  editComment: true,
  threadReplies: true,
  resolveThreads: true,
  reactions: true,
}

function comment(id: string, login: string, body: string, extra: Partial<ChangeRequestComment>) {
  const value: ChangeRequestComment = {
    id,
    kind: 'comment',
    author: { login },
    body,
    createdAt: '2026-12-22T10:00:00Z',
    editedAt: null,
    url: `https://github.com/o/r/pull/7#${id}`,
    ...extra,
  }
  return value
}

export const WRITABLE_ACTIVITY: ChangeRequestActivity = {
  conversation: [
    comment('c1', 'diegogbrisa', 'My own note', {
      viewerCanEdit: true,
      reactions: [{ content: 'thumbs-up', count: 2, viewerReacted: false }],
    }),
    comment('c2', 'mkoval', 'Their note', { viewerCanEdit: false }),
  ],
  reviewThreads: [
    {
      id: 't1',
      path: 'src/stash.ts',
      line: 9,
      side: 'right',
      resolved: false,
      outdated: false,
      viewerCanReply: true,
      viewerCanResolve: true,
      comments: [
        comment('tc1', 'mkoval', 'Is this stash kept?', {
          kind: 'review-comment',
          createdAt: '2026-12-22T11:00:00Z',
        }),
      ],
    },
  ],
  timeline: [],
  truncated: false,
}

export const REFUSED: ChangeRequestWriteResult = {
  status: 'refused',
  code: 'forbidden',
  message: 'GitHub says you cannot write to this pull request.',
}

/** A write that answers when the test says so. */
export function heldWrite() {
  let answer: (result: ChangeRequestWriteResult) => void = () => undefined
  const promise = new Promise<ChangeRequestWriteResult>((resolve) => {
    answer = resolve
  })
  return { promise, answer: (result: ChangeRequestWriteResult) => answer(result) }
}
