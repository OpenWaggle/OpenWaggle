import type { ChangeRequestHostList, ChangeRequestPageRow } from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { act } from '@testing-library/react'
import { pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { host, type PageView, rows } from './pull-requests-page.test-utils'

/* A request synced between GitHub and TanStack Source on the page (ADR 0109): its two copies. */

export const HOSTS: Readonly<Record<'github' | 'tanstack-source', string>> = {
  github: 'github.com',
  'tanstack-source': 'source.tanstack.com',
}

export function copyOn(provider: 'github' | 'tanstack-source', head = 'b157c0f') {
  const owner = provider === 'github' ? 'acme' : '@acme'
  return pageRow(7, {
    title: 'Trim parts when parsing',
    url: `https://${HOSTS[provider]}/${owner}/widgets/pull/7`,
    repository: { provider, host: HOSTS[provider], owner: 'acme', repository: 'widgets' },
    headCommit: head,
    projectPath: null,
  })
}

export const GITHUB = copyOn('github')
export const SOURCE = copyOn('tanstack-source')

/** One host's answer: its rows and the cursor of its next page, or its failure. */
export function part(
  provider: SourceControlProviderId,
  answer: readonly ChangeRequestPageRow[] | 'failed',
  nextCursor: string | null = null,
) {
  const value: ChangeRequestHostList = {
    provider,
    host: provider === 'github' ? HOSTS.github : HOSTS['tanstack-source'],
    scope: 'host',
    capabilities: null,
    outcome:
      answer === 'failed'
        ? { ok: false, code: 'unknown', message: 'The host did not answer.' }
        : { ok: true, value: { items: answer, nextCursor } },
  }
  return value
}

/** Every view answers `parts` from now on, and the page reads them again. */
export async function hostsAnswer(page: PageView | null, ...parts: ChangeRequestHostList[]) {
  for (const view of ['review-requested', 'mine', 'involved']) {
    host.lists.set(view, pageList(...parts))
  }
  if (page !== null) await act(() => page.client.invalidateQueries())
}

/** Which of a row's copies the detail shows: the row's own, its other copy's (the control), or none. */
function openMark(button: HTMLElement) {
  if (button.getAttribute('aria-current') === 'true') return 'row'
  const control = button.nextElementSibling
  return control?.getAttribute('aria-current') === 'true' ? 'other' : null
}

/** The list's rows: their open address, and the other copy's, with which is open. */
export function shownRows() {
  return rows().map((button) => [
    button.dataset.url,
    button.dataset.otherUrl ?? null,
    openMark(button),
  ])
}
