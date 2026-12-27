import type { VcsChangeRequest } from '@shared/types/change-request'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { detail, fakeDriver } from './change-request-service-fixtures'

/** What the fake answers for the repositories of one owner, in the driver's own shape. */
export type OwnerAnswers = Partial<
  Pick<ChangeRequestDriver, 'findForBranch' | 'forkParent' | 'findForForkHead'>
>

export const NO_REQUEST: ChangeRequestOutcome<ChangeRequestSummary> = {
  ok: false,
  code: 'no-change-request',
  message: 'No pull request found for ref.',
}

/** A driver's answer that found `request`, in the repository its URL names. */
export function foundRequest(request: VcsChangeRequest) {
  const [, owner = '', repository = '', number = '0'] =
    /^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/(\d+)/u.exec(request.url) ?? []
  const value: ChangeRequestOutcome<ChangeRequestSummary> = {
    ok: true,
    value: detail({
      ...request,
      repository: { provider: 'github', host: 'github.com', owner, repository },
      number: Number(number),
    }),
  }
  return value
}

/**
 * A GitHub driver of branch and fork lookups whose answers come from the fake of the target
 * repository's owner: no request, and no fork parent, unless the owner's fake says otherwise.
 */
export function ownerChangeRequestDriver(byOwner: Readonly<Record<string, OwnerAnswers>>) {
  const of = (owner: string) => byOwner[owner] ?? {}
  return fakeDriver(
    {
      cachesReads: false,
      findForBranch: async (target, ref) =>
        (await of(target.repository.owner).findForBranch?.(target, ref)) ?? NO_REQUEST,
      forkParent: async (target) =>
        (await of(target.repository.owner).forkParent?.(target)) ?? {
          ok: true,
          value: { found: false },
        },
      findForForkHead: async (target, head) =>
        (await of(target.repository.owner).findForForkHead?.(target, head)) ?? NO_REQUEST,
    },
    { branchLookup: true, forkLookups: true },
  )
}
