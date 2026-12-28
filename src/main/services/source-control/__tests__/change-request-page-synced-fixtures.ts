import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPage, ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { vi } from 'vitest'
import type { ChangeRequestListInput } from '../../../ports/change-request-driver'
import { row } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/* GitHub and TanStack Source drivers whose rows may be synced copies (ADR 0109). */

export const GITHUB: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}
export const SOURCE = {
  ...GITHUB,
  provider: 'tanstack-source' as const,
  host: 'source.tanstack.com',
}
/** A Source repository no GitHub row shares. */
export const LONE = { ...SOURCE, repository: 'gadgets' }
export const GITHUB_HOST = { provider: 'github' as const, host: 'github.com' }
export const SOURCE_HOST = { provider: 'tanstack-source' as const, host: 'source.tanstack.com' }
export const HOSTS = [GITHUB_HOST, SOURCE_HOST]

export const QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }

type ListAnswer = Promise<ChangeRequestOutcome<ChangeRequestPage>>

/** GitHub's host-wide rows, or its failure. */
export function githubDriver(
  answer: readonly ChangeRequestSummary[] | 'failed' = [row(1, GITHUB, { headCommit: 'aaa111' })],
) {
  return fakeDriver(
    {
      listInvolvingViewer: vi.fn(async () =>
        answer === 'failed'
          ? { ok: false as const, code: 'unknown' as const, message: 'GitHub did not answer.' }
          : ok({ items: answer, nextCursor: null }),
      ),
    },
    { hostWideList: true },
  )
}

/** Source's search rows, which name no head, and each repository's open list (`list`). */
export function sourceDriver(
  list: (input: ChangeRequestListInput) => ListAnswer,
  searched: readonly ChangeRequestSummary[] = [
    row(1, SOURCE, { headCommit: null }),
    row(2, SOURCE, { headCommit: null }),
    row(3, LONE, { headCommit: null }),
  ],
) {
  return fakeDriver(
    {
      id: 'tanstack-source',
      listInvolvingViewer: vi.fn(async () => ok({ items: searched, nextCursor: null })),
      list: vi.fn(list),
    },
    { hostWideList: true },
  )
}

/** Each Source repository's open list: acme/widgets #1 and #2, acme/gadgets #3. */
export async function openList(input: ChangeRequestListInput) {
  const repository = input.target.repository.repository
  const items =
    repository === 'gadgets'
      ? [row(3, LONE, { headCommit: 'ccc333' })]
      : [row(1, SOURCE, { headCommit: 'aaa111' }), row(2, SOURCE, { headCommit: 'bbb222' })]
  return ok({ items, nextCursor: null })
}

/** The heads of the Source rows in an answer, in order. */
export async function headsOf(answer: Promise<ChangeRequestPageList>) {
  const part = (await answer).hosts.find((host) => host.provider === 'tanstack-source')
  return part?.outcome.ok === true ? part.outcome.value.items.map((item) => item.headCommit) : null
}
