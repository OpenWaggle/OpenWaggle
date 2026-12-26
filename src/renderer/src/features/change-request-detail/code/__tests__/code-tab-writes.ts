import type {
  ChangeRequestReviewDraft,
  ChangeRequestReviewDraftComment,
  ChangeRequestReviewDraftOperation,
  ChangeRequestReviewDraftResult,
} from '@shared/types/change-request-review-draft'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import { vi } from 'vitest'

/*
 * The Host's writes and review draft for the Code tab's tests. The draft behaves as the Host's: a
 * comment written on another head than the one read reads `outdated`. A test queues a refusal or a
 * write's answer; without one, a change is saved and a write is done.
 */

interface FakeWrites {
  body: string
  comments: ChangeRequestReviewDraftComment[]
  /** Answers for the next draft changes, first queued first. */
  draftAnswers: ChangeRequestReviewDraftResult[]
  /** A refusal of every read, as the Host answers before drafts are ready. */
  readRefusal: ChangeRequestReviewDraftResult | null
  writeAnswers: ChangeRequestWriteResult[]
  /** Holds every write until `release` is called, to see a pending state. */
  hold: boolean
  /** Holds every draft change the same way. */
  holdDrafts: boolean
}

export const writes: FakeWrites = {
  body: '',
  comments: [],
  draftAnswers: [],
  readRefusal: null,
  writeAnswers: [],
  hold: false,
  holdDrafts: false,
}

let held: (() => void)[] = []
let nextId = 1

/** Lets every held write answer, first held first. */
export function release() {
  for (const resolve of held) resolve()
  held = []
}

function draftAt(headCommit: string | null) {
  const draft: ChangeRequestReviewDraft = {
    key: 'github.com/o/r#7',
    body: writes.body,
    comments: writes.comments.map((comment) => ({
      ...comment,
      outdated: comment.headCommit !== headCommit,
    })),
    updatedAt: 1,
    outdated: writes.comments.some((comment) => comment.headCommit !== headCommit),
  }
  const result: ChangeRequestReviewDraftResult = { status: 'saved', draft }
  return result
}

function applyDraft(operation: ChangeRequestReviewDraftOperation) {
  if (operation.op === 'read') return writes.readRefusal ?? draftAt(operation.headCommit)
  const queued = writes.draftAnswers.shift()
  if (queued !== undefined) return queued
  if (operation.op === 'save-comment') {
    const { comment } = operation
    const id = comment.id ?? `comment-${String(nextId++)}`
    const saved = { ...comment, id, createdAt: 1, updatedAt: 1, outdated: false }
    writes.comments = [...writes.comments.filter((entry) => entry.id !== id), saved]
  }
  if (operation.op === 'delete-comment') {
    writes.comments = writes.comments.filter((entry) => entry.id !== operation.id)
  }
  if (operation.op === 'set-body') writes.body = operation.body
  return draftAt(operation.op === 'clear' ? null : operation.headCommit)
}

function heldUntilRelease() {
  return new Promise<void>((resolve) => {
    held.push(resolve)
  })
}

export const changeRequestReviewDraft = vi.fn(
  async (_target: unknown, operation: ChangeRequestReviewDraftOperation) => {
    if (writes.holdDrafts && operation.op !== 'read') await heldUntilRelease()
    return applyDraft(operation)
  },
)

export const writeChangeRequest = vi.fn(async (_target: unknown, write: ChangeRequestWrite) => {
  if (writes.hold) await heldUntilRelease()
  const answer: ChangeRequestWriteResult = writes.writeAnswers.shift() ?? {
    status: 'done',
    detail: null,
  }
  if (answer.status === 'done' && write.action === 'submit-review') writes.comments = []
  return answer
})

/** The draft operations the tab asked for, reads left out. */
export function draftChanges() {
  return changeRequestReviewDraft.mock.calls
    .map(([, operation]) => operation)
    .filter((operation) => operation.op !== 'read')
}

export function writesOf(action: ChangeRequestWrite['action']) {
  return writeChangeRequest.mock.calls
    .map(([, write]) => write)
    .filter((write) => write.action === action)
}

export function resetWrites() {
  writes.body = ''
  writes.comments = []
  writes.draftAnswers = []
  writes.readRefusal = null
  writes.writeAnswers = []
  writes.hold = false
  writes.holdDrafts = false
  held = []
  nextId = 1
  changeRequestReviewDraft.mockClear()
  writeChangeRequest.mockClear()
}
