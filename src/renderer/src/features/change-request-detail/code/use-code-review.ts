import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import type { ChangeRequestFilePatch } from '@shared/types/change-request-hosted'
import { createContext } from 'react'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { isPlaced, patchLines } from './draft-lines'
import { useReviewDrafts } from './use-review-drafts'
import { useViewedFiles } from './use-viewed-files'

/*
 * The Code tab's writes (stories 41 and 42): Viewed marks, draft line comments and the review they
 * go out with. The file pane reads them from `CodeReviewContext`.
 */

/**
 * The person's permissions from the detail the page already read (null where unknown), and
 * whether the request is still open.
 */
function useRequestStanding(url: string) {
  const outcome = useChangeRequestDetail(url).outcome
  const page = outcome?.ok === true ? outcome.value : null
  const state = page?.detail.state
  return { permissions: page?.permissions ?? null, open: state !== 'merged' && state !== 'closed' }
}

export function useCodeReview(
  url: string,
  pin: string | null,
  capabilities: ChangeRequestCapabilities,
  patches: ReadonlyMap<string, ChangeRequestFilePatch>,
) {
  const { permissions, open } = useRequestStanding(url)
  const allowed = permissions === null ? null : new Set(permissions.reviewVerdicts)
  const allowedVerdicts = capabilities.reviewVerdicts.filter(
    (verdict) => allowed === null || allowed.has(verdict),
  )
  const mayComment = capabilities.lineComments && (permissions?.comment ?? true)
  const drafts = useReviewDrafts(url, pin, allowedVerdicts.length > 0 || mayComment)
  // A merged or closed request offers a review only for drafts already written on it.
  const verdicts = open || drafts.comments.length > 0 ? allowedVerdicts : []
  const viewed = useViewedFiles(url, capabilities.viewedFilesOnHost, patches)
  const linesOf = (path: string) => {
    const patch = patches.get(path)
    return patch === undefined ? null : patchLines(patch.patch)
  }
  const sent = drafts.comments.filter((comment) => isPlaced(comment, linesOf(comment.path)))
  const outdated = drafts.comments.filter((comment) => !isPlaced(comment, linesOf(comment.path)))
  return {
    viewed,
    drafts,
    verdicts,
    sent,
    outdated,
    /** Lines can be selected to comment: the host and the person allow it and drafts are kept. */
    lineComments: mayComment && pin !== null && drafts.loaded && drafts.refusal === null,
  }
}

export type CodeReview = ReturnType<typeof useCodeReview>

/** The Code tab's writes for the file pane; null outside the tab. */
export const CodeReviewContext = createContext<CodeReview | null>(null)
