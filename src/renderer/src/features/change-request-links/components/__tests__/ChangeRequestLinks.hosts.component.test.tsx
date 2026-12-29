import { SessionId } from '@shared/types/brand'
import { linkedChangeRequestIdentityFromUrl } from '@shared/utils/change-request-url'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { changeRequestMentionItems } from '../../lib/change-request-mention-items'
import { ChangeRequestMentionChip } from '../ChangeRequestMentionChip'
import { ChangeRequestMentionList } from '../ChangeRequestMentionList'
import { LinkedRequestPreview, UnlinkedRequestPreview } from '../ChangeRequestPreviewCard'

/*
 * The `#` list, the chip a pick becomes and the hover card write a request's number as its host
 * does: `!2` for a GitLab merge request, `#7` for a GitHub pull request.
 */

const GITLAB_URL = 'https://gitlab.example.test/acme/tools/widgets/-/merge_requests/2'
const GITHUB_URL = 'https://github.com/acme/app/pull/7'

function Panel({ children }: { readonly children: ReactNode }) {
  return <div>{children}</div>
}

function linkedView(url: string, provider: LinkedChangeRequestView['provider'], number: number) {
  const view: LinkedChangeRequestView = {
    sessionId: SessionId('session-1'),
    key: url,
    url,
    provider,
    host: new URL(url).host,
    repository: 'acme/tools/widgets',
    number,
    title: 'Fix the widget',
    state: 'open',
    draft: false,
    checks: { state: 'unknown', passed: 0, failed: 0, pending: 0, waiting: 0, failedNames: [] },
    reviewDecision: null,
    unresolvedCommentCount: null,
    source: 'person',
    linkedAt: 0,
    readAt: null,
    watched: false,
    watch: null,
  }
  return view
}

describe('a request on each host', () => {
  // Failed against MentionRow in ChangeRequestMentionList.tsx, which wrote `#{item.number}`.
  it('lists a GitLab merge request with ! and a GitHub pull request with #', () => {
    const items = changeRequestMentionItems(
      [],
      [
        { title: 'Fix the widget', url: GITLAB_URL, baseRef: 'main', headRef: 'a', state: 'open' },
        { title: 'Speed up', url: GITHUB_URL, baseRef: 'main', headRef: 'b', state: 'open' },
      ],
    )
    render(
      <ChangeRequestMentionList
        list={{ items, status: { kind: 'ready' }, provider: 'gitlab', query: '' }}
        highlightIndex={0}
        position={{ top: 0, left: 0 }}
        Panel={Panel}
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    )

    expect(screen.getByRole('button', { name: /!2Fix the widget/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /#7Speed up/ })).toBeInTheDocument()
  })

  // Failed against ChangeRequestMentionChip.tsx, which wrote `#${mention.number}`.
  it('writes a GitLab chip with !', () => {
    render(
      <ChangeRequestMentionChip
        mention={{ url: GITLAB_URL, number: 2, title: 'Fix the widget', state: 'open' }}
      />,
    )

    expect(screen.getByText('!2')).toBeInTheDocument()
    expect(screen.getByTitle('!2 · Fix the widget · Open')).toBeInTheDocument()
  })

  // Failed against PreviewHeading in ChangeRequestPreviewCard.tsx, which wrote `#{number}`.
  it('heads a GitLab card with !, linked or not', () => {
    const identity = linkedChangeRequestIdentityFromUrl(GITLAB_URL)
    if (identity === null) throw new Error('not a request address')
    render(
      <>
        <LinkedRequestPreview view={linkedView(GITLAB_URL, 'gitlab', 2)} />
        <UnlinkedRequestPreview identity={identity} canLink={false} />
      </>,
    )

    expect(screen.getAllByText('!2')).toHaveLength(2)
    expect(screen.queryByText('#2')).toBeNull()
  })

  // Failed against WELL_KNOWN_HOSTS in ChangeRequestPreviewCard.tsx, which left out
  // source.tanstack.com and so wrote the host before every TanStack Source repository.
  it('writes a TanStack Source repository without its host, and a self-hosted one with it', () => {
    const url = 'https://source.tanstack.com/@acme/app/pull/4'
    render(
      <>
        <LinkedRequestPreview
          view={{ ...linkedView(url, 'tanstack-source', 4), repository: 'acme/app' }}
        />
        <LinkedRequestPreview
          view={{
            ...linkedView('https://src.acme.io/@acme/api/pull/5', 'tanstack-source', 5),
            repository: 'acme/api',
          }}
        />
      </>,
    )

    expect(screen.getByTitle('acme/app')).toBeInTheDocument()
    expect(screen.getByTitle('src.acme.io/acme/api')).toBeInTheDocument()
  })

  // ChangeRequestPreviewCard.tsx said "2 checks running" of a run waiting for approval.
  it('says which checks wait for approval apart from the running ones', () => {
    const checks = {
      state: 'pending',
      passed: 3,
      failed: 0,
      pending: 2,
      waiting: 1,
      failedNames: [],
    } as const
    render(<LinkedRequestPreview view={{ ...linkedView(GITHUB_URL, 'github', 7), checks }} />)

    expect(
      screen.getByText('1 waiting for approval, 1 check running, 3 passed'),
    ).toBeInTheDocument()
  })
})
