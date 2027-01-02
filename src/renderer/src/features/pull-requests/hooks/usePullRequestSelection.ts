import { useNavigate, useSearch } from '@tanstack/react-router'
import { PULL_REQUESTS_ISSUES_PAGE_ID } from '@/shared/lib/sidebar-pages'

const PAGE = PULL_REQUESTS_ISSUES_PAGE_ID

/**
 * The request the Pull requests tab shows, kept in the page's link (`?request=<address>`), so a
 * link opens it, on its own tab, and Back returns to the one before. Opening a request pushes an entry; a new request or closing
 * drops the detail's tab, which belongs to the request it was chosen on. Another copy of the same
 * request keeps it.
 */
export function usePullRequestSelection() {
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const selected = typeof search.request === 'string' ? search.request : null

  function open(url: string) {
    if (url === selected) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: { request: url } })
  }

  /** The open request's other copy: the detail keeps its tab, where that copy's host has it. */
  function openCopy(url: string) {
    if (url === selected) return
    const tab = typeof search.tab === 'string' ? search.tab : undefined
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: { request: url, tab } })
  }

  function close() {
    if (selected === null) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: { kind: 'pull-requests' } })
  }

  return { selected, open, openCopy, close }
}
