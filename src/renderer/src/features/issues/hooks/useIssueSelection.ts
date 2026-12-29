import { useNavigate, useSearch } from '@tanstack/react-router'

const PAGE = 'issues'

/** Keeps the selected issue URL in `?issue=<url>` so links and Back/Forward navigation reopen it. */
export function useIssueSelection() {
  const search = useSearch({ strict: false })
  const navigate = useNavigate()
  const selected = typeof search.issue === 'string' ? search.issue : null

  function open(url: string) {
    if (url === selected) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: { issue: url } })
  }

  function close() {
    if (selected === null) return
    void navigate({ to: '/pages/$page', params: { page: PAGE }, search: {} })
  }

  return { selected, open, close }
}
