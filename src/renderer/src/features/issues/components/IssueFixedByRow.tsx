import type { IssueFixedBy } from '@shared/types/issue-tracker'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { PULL_REQUESTS_ISSUES_PAGE_ID } from '@/shared/lib/sidebar-pages'
import { Button } from '@/shared/ui/Button'

const STATE_GLYPH = {
  open: { Icon: GitPullRequest, tone: 'text-success', words: 'open' },
  draft: { Icon: GitPullRequestDraft, tone: 'text-neutral', words: 'draft' },
  merged: { Icon: GitMerge, tone: 'text-review', words: 'merged' },
  closed: { Icon: GitPullRequestClosed, tone: 'text-error-text', words: 'closed' },
} as const

/**
 * "Fixed by": the pull or merge requests the host says will close this issue, each a link that
 * opens the request on the Pull requests tab of the same page. Nothing when the host names none.
 */
export function IssueFixedByRow({ fixedBy }: { readonly fixedBy: readonly IssueFixedBy[] }) {
  const navigate = useNavigate()
  if (fixedBy.length === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="w-16 shrink-0 text-text-tertiary">Fixed by</span>
      <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {fixedBy.map((request) => {
          const { Icon, tone, words } = STATE_GLYPH[request.state]
          return (
            <li key={request.url} className="min-w-0">
              <Button
                variant="secondary"
                size="xs"
                title={`Open #${String(request.number)} on Pull requests: ${request.title}`}
                leftIcon={<Icon aria-hidden="true" className={`size-3 ${tone}`} />}
                onClick={() =>
                  void navigate({
                    to: '/pages/$page',
                    params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
                    search: { request: request.url },
                  })
                }
                className="h-6 max-w-64"
              >
                <span className="min-w-0 truncate">
                  #{request.number} {request.title}
                </span>
                <span className="sr-only">, {words}</span>
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
