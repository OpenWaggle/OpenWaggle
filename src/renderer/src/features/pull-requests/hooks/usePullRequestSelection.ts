import { useNavigate, useSearch } from '@tanstack/react-router'

const PAGE = 'pull-requests'

/**
 * The request the page shows, kept in the page's link (`?request=<address>`), so a link opens it
 * and Back returns to the one before. Opening a request pushes an entry; a new request or closing
 * drops the detail's tab, which belongs to the request it was chosen on.
 */
export function usePullRequestSelection() {
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const selected = typeof search.request === 'string' ? search.request : null

  function open(url: string) {
    if (url === selected) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: { request: url } })
  }

  function close() {
    if (selected === null) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: {} })
  }

  return { selected, open, close }
}
