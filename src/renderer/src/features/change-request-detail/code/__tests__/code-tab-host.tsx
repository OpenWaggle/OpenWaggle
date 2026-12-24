import type {
  ChangeRequestDiffFile,
  ChangeRequestDiffFiles,
  ChangeRequestFilePatch,
  ChangeRequestViewedFiles,
  ChangeRequestViewerPermissions,
} from '@shared/types/change-request-hosted'
import type { GitFileDiff } from '@shared/types/git'
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { Button } from '@/shared/ui/Button'

/*
 * A fake Host for the Code tab's tests: `readChangeRequest` answers each section from `host`, which
 * a test changes between reads. The diff view is stubbed to the patch it would draw; the real one
 * is checked in the hidden app. It imports no component of the tab, so the mocks can load it.
 */

export const REQUEST_URL = 'https://github.com/o/r/pull/7'

type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly message: string }

export interface FakeHost {
  /** Pages of files by cursor (`null` for the first). */
  pages: Map<string | null, Outcome<ChangeRequestDiffFiles>>
  patches: Map<string, Outcome<ChangeRequestFilePatch>>
  viewed: Outcome<ChangeRequestViewedFiles>
  /** The detail's permissions and state; the tab reads nothing else of it. */
  detail: Outcome<FakeDetail>
}

interface FakeDetail {
  readonly permissions: ChangeRequestViewerPermissions | null
  readonly detail: { readonly state: 'open' | 'merged' }
}

/** The detail read: the person's permissions, on an open request unless `state` says merged. */
export function detailWith(
  permissions: ChangeRequestViewerPermissions | null,
  state: FakeDetail['detail']['state'] = 'open',
) {
  return ok<FakeDetail>({ permissions, detail: { state } })
}

export const host: FakeHost = {
  pages: new Map(),
  patches: new Map(),
  viewed: ok({ files: [], truncated: false }),
  detail: detailWith(null),
}

export function ok<T>(value: T) {
  const outcome: Outcome<T> = { ok: true, value }
  return outcome
}

export function failed(code: string, message: string) {
  const outcome: Outcome<never> = { ok: false, code, message }
  return outcome
}

export function file(
  path: string,
  change: ChangeRequestDiffFile['change'] = 'modified',
  counts = [1, 1],
  previousPath: string | null = null,
) {
  const [additions = 0, deletions = 0] = counts
  const value: ChangeRequestDiffFile = { path, previousPath, change, additions, deletions }
  return value
}

export function patch(path: string, text = '@@ -1 +1 @@\n-old\n+new', truncated = false) {
  return ok<ChangeRequestFilePatch>({ path, patch: text, truncated })
}

type SectionRequest =
  | string
  | { readonly section: string; readonly cursor?: string | null; readonly path?: string }

function answer(request: SectionRequest) {
  if (typeof request === 'string') {
    if (request === 'detail') return host.detail
    return request === 'viewed-files' ? host.viewed : failed('unsupported', '')
  }
  if (request.section === 'files') {
    return host.pages.get(request.cursor ?? null) ?? failed('not-found', 'No page')
  }
  return host.patches.get(request.path ?? '') ?? failed('not-found', 'No patch')
}

export const readChangeRequest = vi.fn(async (_target: unknown, request: SectionRequest) => ({
  section: typeof request === 'string' ? request : request.section,
  outcome: answer(request),
}))

/** The reads of one section, as `[cursor or path]`. */
export function readsOf(section: string) {
  return readChangeRequest.mock.calls
    .map(([, request]) => request)
    .filter((request) => (typeof request === 'string' ? request : request.section) === section)
    .map((request) =>
      typeof request === 'string' ? request : (request.path ?? request.cursor ?? null),
    )
}

/** The head commit each read of one section named, or null where it named none. */
export function headsOf(section: string) {
  return readChangeRequest.mock.calls
    .map(([, request]) => request)
    .filter((request) => typeof request !== 'string' && request.section === section)
    .map((request) =>
      typeof request !== 'string' && 'headCommit' in request ? (request.headCommit ?? null) : null,
    )
}

export function resetHost() {
  host.pages = new Map()
  host.patches = new Map()
  host.viewed = ok({ files: [], truncated: false })
  host.detail = detailWith(null)
  readChangeRequest.mockClear()
}

/** What the stub needs of the diff view's review. */
interface StubReview {
  readonly comments: readonly { readonly id: string; readonly filePath: string }[]
  readonly activeCommentLocation: { readonly filePath: string } | null
  readonly onSetActiveComment: (location: {
    readonly filePath: string
    readonly line: number
    readonly endLine: number
    readonly lineType: 'add' | 'remove'
  }) => void
  readonly renderAnnotation?: (metadata: {
    readonly kind: 'draft' | 'pending'
    readonly filePath: string
    readonly commentId?: string
  }) => ReactNode
}

/**
 * The diff view as the patch it would draw, and whether it lets lines be selected. Where it does,
 * "Select lines 1 to 2" selects that range of the new side, and the review's annotations draw
 * below, as the real view draws them on their lines.
 */
export function StubDiffCodeView(props: {
  readonly files: readonly GitFileDiff[]
  readonly lineSelection?: boolean
  readonly review: StubReview
}) {
  const path = props.files[0]?.path ?? ''
  const { review } = props
  return (
    <div>
      <pre data-testid="diff" data-line-selection={String(props.lineSelection ?? true)}>
        {props.files.map((entry) => entry.diff).join('')}
      </pre>
      {props.lineSelection === false ? null : (
        <Button
          onClick={() =>
            review.onSetActiveComment({ filePath: path, line: 1, endLine: 2, lineType: 'add' })
          }
        >
          Select lines 1 to 2
        </Button>
      )}
      {review.comments.map((comment) => (
        <div key={comment.id} data-testid="annotation">
          {review.renderAnnotation?.({ kind: 'pending', filePath: path, commentId: comment.id })}
        </div>
      ))}
      {review.activeCommentLocation === null ? null : (
        <div data-testid="annotation">
          {review.renderAnnotation?.({ kind: 'draft', filePath: path })}
        </div>
      )}
    </div>
  )
}
