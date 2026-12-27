/*
 * GitLab keeps a merge request's draft state in its title: a title that starts with `Draft:`,
 * `[Draft]` or `(Draft)`, in any case and repeated, is a draft (MergeRequest::DRAFT_REGEX with
 * Gitlab::Regex.merge_request_draft, the same from 16.3 to 18.x). The page shows the title without
 * the prefix, as GitLab's own pages do, and a title edit keeps the prefix so the draft stays one.
 */

const DRAFT_PREFIX = /^(?:\[draft\]|\(draft\)|draft:)+\s*/iu

/** The title as shown: without GitLab's draft prefix. */
export function draftlessTitle(title: string) {
  return title.replace(DRAFT_PREFIX, '')
}

/** The title GitLab reads as a draft: `Draft: ` added unless it has a draft prefix already. */
export function draftTitle(title: string) {
  return DRAFT_PREFIX.test(title) ? title : `Draft: ${title}`
}
