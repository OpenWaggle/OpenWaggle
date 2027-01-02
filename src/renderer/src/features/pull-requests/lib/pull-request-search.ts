import type { PullRequestRowData } from './pull-request-synced-rows'

/** What a typed search is compared with: trimmed, and case does not matter. */
export function normalizedSearch(text: string) {
  return text.trim().toLowerCase()
}

/**
 * Whether a row answers the text typed in the list's search box, as the design's search does: the
 * words of its title, its repository, its number (`#655`, or `!212` on a GitLab host) and its
 * author. An empty search keeps every row. It narrows the rows the list holds as the person types,
 * and reads nothing from the host.
 */
export function rowMatchesSearch(row: PullRequestRowData, search: string) {
  const text = normalizedSearch(search)
  if (text === '') return true
  const { owner, repository } = row.repository
  const haystack = [
    row.title,
    `${owner}/${repository}`,
    `#${String(row.number)}`,
    `!${String(row.number)}`,
    row.author ?? '',
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(text)
}
