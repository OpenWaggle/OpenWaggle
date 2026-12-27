import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type {
  ChangeRequestHostList,
  ChangeRequestListCapabilities,
  ChangeRequestPageRow,
} from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/git'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { host, hostApi, renderPullRequestsPage, resetPage } from './pull-requests-page.test-utils'

/* One page for a person on GitHub, GitLab and TanStack Source (#702, pull request 5). */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

function rowOn(
  provider: SourceControlProviderId,
  hostName: string,
  number: number,
  day: number,
  title: string,
) {
  const path =
    provider === 'gitlab' ? `/-/merge_requests/${String(number)}` : `/pull/${String(number)}`
  const owner = provider === 'tanstack-source' ? '@acme' : 'acme'
  return pageRow(number, {
    title,
    url: `https://${hostName}/${owner}/jotter${path}`,
    repository: { provider, host: hostName, owner: 'acme', repository: 'jotter' },
    updatedAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`,
  })
}

/** What every driver declares today: each lists across its host (GitLab since stage 2). */
const HOST_WIDE: ChangeRequestListCapabilities = {
  listStates: ['open', 'closed', 'merged', 'all'],
  hostWideList: true,
  hostListFilters: ['draft', 'labels'],
  checks: true,
  draftRequests: true,
  labels: true,
}

function part(
  provider: SourceControlProviderId,
  hostName: string,
  answer: readonly ChangeRequestPageRow[] | ChangeRequestFailure,
) {
  const outcome: ChangeRequestHostList['outcome'] =
    'ok' in answer ? answer : { ok: true, value: { items: answer, nextCursor: null } }
  const value: ChangeRequestHostList = {
    provider,
    host: hostName,
    scope: 'host',
    capabilities: HOST_WIDE,
    outcome,
  }
  return value
}

function notSignedIn(provider: SourceControlProviderId, hostName: string, cli: 'glab' | 'src') {
  const failure: ChangeRequestFailure = {
    ok: false,
    code: 'not-authenticated',
    message: `${cli} is not signed in to ${hostName}.`,
    attention: {
      kind: 'not-signed-in',
      provider,
      host: hostName,
      cli,
      environmentTokenIgnored: false,
      ignoredTokenVariables: [],
    },
  }
  return failure
}

const GITHUB = rowOn('github', 'github.com', 3, 12, 'Fix the parser')
const GITLAB = rowOn('gitlab', 'gitlab.com', 212, 14, 'Add a theme')
const SOURCE = rowOn('tanstack-source', 'source.tanstack.com', 7, 13, 'Update docs')
const failureRows = () =>
  screen.getAllByText(
    (_text, element) => element?.getAttribute('data-qa') === 'pull-request-host-failure',
  )
const requestRows = () => screen.getAllByRole('button', { name: /(pull|merge) request:/u })

beforeEach(() => {
  resetPage()
  bridge.api = hostApi()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a page of three providers', () => {
  it('lists them as one, newest first, each with its mark and its sign', async () => {
    const list = pageList(
      part('github', 'github.com', [GITHUB]),
      part('gitlab', 'gitlab.com', [GITLAB]),
      part('tanstack-source', 'source.tanstack.com', [SOURCE]),
    )
    for (const view of ['review-requested', 'mine', 'involved']) host.lists.set(view, list)
    await renderPullRequestsPage()

    fireEvent.click(await screen.findByRole('tab', { name: /Mine/u }))
    await waitFor(() => expect(requestRows()).toHaveLength(3))
    const [first, second, third] = requestRows()
    expect(first).toHaveTextContent('Open merge request: Add a theme')
    expect(first).toHaveTextContent('acme/jotter !212')
    expect(within(first ?? document.body).getByTitle('GitLab, gitlab.com')).toHaveTextContent('GL')
    expect(second).toHaveTextContent('Open pull request: Update docs')
    expect(second).toHaveTextContent('acme/jotter #7')
    expect(
      within(second ?? document.body).getByTitle('TanStack Source, source.tanstack.com'),
    ).toHaveTextContent('SRC')
    expect(third).toHaveTextContent('Open pull request: Fix the parser')
    expect(third).toHaveTextContent('acme/jotter #3')
    // GitHub, the common case, has no mark.
    expect(within(third ?? document.body).queryByText(/^(GL|SRC)$/u)).toBeNull()
  })

  it('lists GitLab in every group, and says quietly only what a host without a driver cannot read', async () => {
    const noDriver: ChangeRequestHostList = {
      provider: 'github',
      host: 'git.corp.example',
      scope: 'host',
      capabilities: null,
      outcome: {
        ok: false,
        code: 'unsupported',
        message: 'OpenWaggle has no driver for git.corp.example.',
      },
    }
    host.lists.set('review-requested', pageList(part('gitlab', 'gitlab.com', [GITLAB]), noDriver))
    host.lists.set(
      'mine',
      pageList(part('tanstack-source', 'source.tanstack.com', [SOURCE]), noDriver),
    )
    host.lists.set('involved', pageList(part('github', 'github.com', [GITHUB]), noDriver))
    await renderPullRequestsPage()

    await waitFor(() => expect(requestRows()).toHaveLength(3))
    const review = screen.getByRole('heading', { level: 3, name: /^Needs my review/u })
    expect(review).toHaveAccessibleName('Needs my review, 1 request')
    expect(requestRows()[0]).toHaveTextContent('acme/jotter !212')
    // Said once above the groups, with no failure mark; GitLab gets no line of its own.
    const notes = screen.getAllByText(/has no driver/u)
    expect(notes).toHaveLength(1)
    expect(notes[0]?.closest('[data-qa]')).toHaveAttribute('data-qa', 'pull-request-host-note')
    expect(screen.queryByText(/gitlab\.com:/u)).toBeNull()
  })

  it('gives each host that failed its own row with what fixes it', async () => {
    const missingGlab: ChangeRequestFailure = {
      ok: false,
      code: 'cli-missing',
      message: 'GitLab CLI (glab) is not installed.',
      attention: { kind: 'cli-missing', provider: 'gitlab', host: 'git.corp.example', cli: 'glab' },
    }
    const list = pageList(
      part('github', 'github.com', [GITHUB]),
      part('gitlab', 'gitlab.com', notSignedIn('gitlab', 'gitlab.com', 'glab')),
      part('gitlab', 'git.corp.example', missingGlab),
      part(
        'tanstack-source',
        'source.tanstack.com',
        notSignedIn('tanstack-source', 'source.tanstack.com', 'src'),
      ),
      part('tanstack-source', 'src.corp.example', {
        ok: false,
        code: 'unknown',
        message: 'src.corp.example did not answer.',
      }),
    )
    for (const view of ['review-requested', 'mine', 'involved']) host.lists.set(view, list)
    const { router } = await renderPullRequestsPage()

    fireEvent.click(await screen.findByRole('tab', { name: /Mine/u }))
    await waitFor(() => expect(failureRows()).toHaveLength(4))
    const [signedOut, missing, noLogin, down] = failureRows()
    expect(signedOut).toHaveTextContent('gitlab.com: glab is not signed in to gitlab.com.')
    expect(missing).toHaveTextContent('git.corp.example: GitLab CLI (glab) is not installed.')
    expect(noLogin).toHaveTextContent(
      'source.tanstack.com: src is not signed in to source.tanstack.com.',
    )
    for (const failed of [signedOut, missing, noLogin]) {
      expect(
        within(failed ?? document.body).getByRole('button', {
          name: 'Open Settings > Connections',
        }),
      ).toBeInTheDocument()
    }
    expect(within(down ?? document.body).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(requestRows()).toHaveLength(1)
    fireEvent.click(
      within(noLogin ?? document.body).getByRole('button', { name: 'Open Settings > Connections' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/connections'))
  })
})
