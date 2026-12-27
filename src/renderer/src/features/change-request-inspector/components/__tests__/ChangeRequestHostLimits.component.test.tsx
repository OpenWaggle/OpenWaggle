import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import type { SourceControlProviderId } from '@shared/types/git'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksPane } from '../ChangeRequestChecksPane'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import { ChangeRequestConversationTab } from '../ChangeRequestConversationTab'
import { ChangeRequestMarkdown } from '../ChangeRequestMarkdown'
import type { InspectorContext } from '../inspector-links'
import { type MarkdownImages, InspectorMarkdownContext } from '../inspector-markdown'
import { answerReads, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

/*
 * What a host without some of GitHub's parts shows in their place (ADR 0109): an image the host
 * cannot send, and a check whose page is on another site than the request.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

function contextOn(provider: SourceControlProviderId) {
  const context: InspectorContext = {
    ownerKey: 'session-a',
    provider,
    terminal: null,
    onRecheck: () => undefined,
  }
  return context
}

const COMMENT: ChangeRequestComment = {
  id: 'c1',
  kind: 'comment',
  author: { login: 'mkoval' },
  body: 'The flow: ![diagram](https://gitlab.com/uploads/a.png)',
  createdAt: '2026-12-22T12:00:00Z',
  editedAt: null,
  url: 'https://gitlab.com/o/r/-/merge_requests/7#note_1',
}

function renderMarkdown(text: string, images: MarkdownImages | null) {
  return <ChangeRequestMarkdown images={images}>{text}</ChangeRequestMarkdown>
}

function check(id: string, name: string, url: string) {
  const value: ChangeRequestCheck = { id, name, status: 'passed', url }
  return value
}

const GITHUB_CI = check('gh-1', 'GitHub CI', 'https://github.com/o/r/runs/1')
const PREVIEW = check('st-2', 'Preview', 'https://vercel.com/o/r/2')
const SOURCE_CI = check('job-3', 'Source CI', 'https://source.tanstack.com/@o/r/ci/runs/3')

function answerChecks(checks: readonly ChangeRequestCheck[]) {
  answerReads({
    checks: { ok: true, value: { headCommit: 'abc', state: 'passing', checks, truncated: false } },
  })
}

beforeEach(() => {
  resetInspectorApi()
})

describe('a host without some parts', () => {
  // Checked against `subjectImages` in ChangeRequestMarkdownImage.tsx: without `images`, the image
  // was a bare `[Image: diagram]` with no way to see it.
  it('names an image it cannot read and links to it on the host', async () => {
    answerReads({
      conversation: {
        ok: true,
        value: { conversation: [COMMENT], reviewThreads: [], timeline: [], truncated: false },
      },
    })
    renderWithQueryClient(
      <InspectorMarkdownContext value={renderMarkdown}>
        <ChangeRequestConversationTab url={REQUEST_URL} context={contextOn('gitlab')} />
      </InspectorMarkdownContext>,
    )

    expect(await screen.findByText('[Image: diagram]')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'See it on GitLab' })).toHaveAttribute(
      'href',
      COMMENT.url,
    )
    expect(document.querySelector('img')).toBeNull()
  })

  // Checked against `linkSiteName` in inspector-links.tsx: every check's page was said to be on
  // the request's host, so a check synced from GitHub read "on TanStack Source".
  it('names the site each check’s page is on', async () => {
    answerChecks([GITHUB_CI, PREVIEW])
    renderWithQueryClient(
      <ChangeRequestChecksTab url="https://github.com/o/r/pull/7" context={contextOn('github')} />,
    )

    expect(
      await screen.findByRole('button', { name: 'Open “GitHub CI” on GitHub' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open “Preview” on vercel.com' })).toBeInTheDocument()
  })

  // Checked against `linkSiteName` in inspector-links.tsx: a GitHub page linked from a TanStack
  // Source request is named by its host, not TanStack Source.
  it('names github.com for a TanStack Source check copied from GitHub', async () => {
    answerChecks([SOURCE_CI, GITHUB_CI])
    renderWithQueryClient(
      <ChangeRequestChecksTab
        url="https://source.tanstack.com/@o/r/pull/7"
        context={contextOn('tanstack-source')}
      />,
    )

    expect(
      await screen.findByRole('button', { name: 'Open “Source CI” on TanStack Source' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Open “GitHub CI” on github.com' }),
    ).toBeInTheDocument()
  })

  // Checked against `linkSiteName` in CheckLogViewer.tsx: the log of a check that did not run on
  // TanStack Source CI said its whole log was on TanStack Source.
  it('says a synced check has no log here, and where its page is', async () => {
    const SENTENCE =
      'This check did not run on TanStack Source CI, which keeps no log or re-run of it. Open its page.'
    answerReads({
      checks: {
        ok: true,
        value: { headCommit: 'abc', state: 'passing', checks: [GITHUB_CI], truncated: false },
      },
      checkLog: {
        ok: true,
        value: {
          checkId: 'gh-1',
          name: 'GitHub CI',
          url: GITHUB_CI.url,
          log: null,
          truncated: false,
          detail: SENTENCE,
        },
      },
    })
    const user = userEvent.setup()
    renderWithQueryClient(
      <ChangeRequestChecksPane
        url="https://source.tanstack.com/@o/r/pull/7"
        context={contextOn('tanstack-source')}
        logs
      />,
    )

    await user.click(await screen.findByRole('button', { name: /^Log/u }))

    expect(await screen.findByText(SENTENCE)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Open the whole log of GitHub CI on github.com' }),
    ).toBeInTheDocument()
  })
})
