import type {
  ChangeRequestResult,
  SourceControlProviderId,
  SourceControlRepositoryIdentity,
  VcsChangeRequest,
  VcsChangeRequestDetails,
} from '@shared/types/change-request'
import {
  type ChangeRequestCapabilities,
  type ChangeRequestFailure,
  type ChangeRequestOutcome,
  type ChangeRequestRepositoryTarget,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import {
  type ChangeRequestDetail,
  type ChangeRequestSummary,
  changeRequestChecksState,
} from '@shared/types/change-request-hosted'
import { sourceControlCliForProvider } from '@shared/types/source-control'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { SourceControlProvider } from '../../ports/source-control-provider'
import { resolveRepositoryChangeRequestIdentity } from './repository-context'

/*
 * The gh and glab CLI adapters (ADR 0012) as drivers of the change-request contract, for what
 * they already do: the signed-in account, open requests of one repository, summary and detail,
 * create, merge pinned to a head commit, checkout, a branch's request and fork lookups. Every
 * other capability is off. The CLI runs in a checkout, so a target without a working path is
 * refused. GitLab is served by it; GitHub only in tests and for checkout through the old port.
 * The service caches none of its reads: each runs the CLI, as every caller did before the service.
 */

/** What the CLI adapters can do today. */
export const LEGACY_CLI_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open'],
  actions: ['merge'],
  mergeMethods: ['merge', 'squash', 'rebase'],
  create: true,
  draftRequests: true,
  checkout: true,
  branchLookup: true,
  forkLookups: true,
}

/** The CLI adapter bound to one repository and its remembered Provider account, if any. */
export type OpenLegacySourceControlProvider = (
  repository: SourceControlRepositoryIdentity,
) => Promise<SourceControlProvider | null>

function failure(code: ChangeRequestFailure['code'], message: string) {
  const value: ChangeRequestFailure = { ok: false, code, message }
  return value
}

/** The request number in a provider URL that belongs to the repository, or null. */
function requestNumber(repository: SourceControlRepositoryIdentity, url: string) {
  const identity = resolveRepositoryChangeRequestIdentity(repository, url)
  return identity ? Number(identity.reference) : null
}

function toSummary(
  repository: SourceControlRepositoryIdentity,
  number: number,
  request: VcsChangeRequest,
) {
  const summary: ChangeRequestSummary = {
    ...request,
    repository,
    number,
    headCommit: null,
    author: null,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    updatedAt: null,
  }
  return summary
}

function toDetail(repository: SourceControlRepositoryIdentity, details: VcsChangeRequestDetails) {
  const detail: ChangeRequestDetail = {
    ...details,
    repository,
    number: Number(details.reference),
    checksState: changeRequestChecksState(details.checks),
    updatedAt: null,
    body: null,
  }
  return detail
}

function summaryOutcome(
  repository: SourceControlRepositoryIdentity,
  result: ChangeRequestResult,
  expected: number | null,
) {
  if (!result.ok) return result
  const number = requestNumber(repository, result.changeRequest.url)
  if (number === null || (expected !== null && number !== expected)) {
    return failure(
      'invalid-target',
      'The CLI answered with a change request of another repository.',
    )
  }
  const value: ChangeRequestOutcome<ChangeRequestSummary> = {
    ok: true,
    value: toSummary(repository, number, result.changeRequest),
  }
  return value
}

function detailOutcome(
  repository: SourceControlRepositoryIdentity,
  result:
    | { readonly ok: true; readonly changeRequest: VcsChangeRequestDetails }
    | ChangeRequestFailure,
  expected: number,
) {
  if (!result.ok) return result
  if (requestNumber(repository, result.changeRequest.url) !== expected) {
    return failure(
      'invalid-target',
      'The CLI answered with a change request of another repository.',
    )
  }
  const value: ChangeRequestOutcome<ChangeRequestDetail> = {
    ok: true,
    value: toDetail(repository, result.changeRequest),
  }
  return value
}

/** A success stamped with the account the CLI acted as, when it knows. */
function withAccount<T>(outcome: ChangeRequestOutcome<T>, account: string | null) {
  return outcome.ok && account !== null ? { ...outcome, account } : outcome
}

export function createLegacyCliChangeRequestDriver(
  id: SourceControlProviderId,
  openProvider: OpenLegacySourceControlProvider,
) {
  const cli = sourceControlCliForProvider(id)

  /** Run one adapter call in the target's checkout, as its remembered account. */
  async function withProvider<T>(
    target: ChangeRequestRepositoryTarget,
    run: (provider: SourceControlProvider, workingPath: string) => Promise<ChangeRequestOutcome<T>>,
  ) {
    const workingPath = target.workingPath
    if (workingPath === undefined) {
      return failure('invalid-target', `The ${cli} CLI needs a checkout of the repository.`)
    }
    const provider = await openProvider(target.repository)
    if (!provider) {
      return failure('unsupported', `The ${cli} CLI does not serve ${target.repository.host}.`)
    }
    return withAccount(await run(provider, workingPath), provider.account())
  }

  const driver: ChangeRequestDriver = {
    id,
    capabilities: LEGACY_CLI_CHANGE_REQUEST_CAPABILITIES,
    cachesReads: false,
    needsCheckout: true,
    viewer: (target) =>
      withProvider(target, async (provider, workingPath) => {
        const result = await provider.authStatus(workingPath)
        if (!result.ok) return result
        if (!result.status.authenticated) {
          return failure('not-authenticated', `The ${cli} CLI is not signed in to this host.`)
        }
        if (result.status.account === null) {
          return failure('unknown', `The ${cli} CLI did not name its signed-in account.`)
        }
        return { ok: true, value: { login: result.status.account } }
      }),
    list: (input) =>
      withProvider(input.target, async (provider, workingPath) => {
        const result = await provider.listChangeRequests(workingPath)
        if (!result.ok) return result
        const { repository } = input.target
        const items = result.changeRequests.flatMap((request) => {
          const number = requestNumber(repository, request.url)
          return number === null ? [] : [toSummary(repository, number, request)]
        })
        return { ok: true, value: { items: items.slice(0, input.limit), nextCursor: null } }
      }),
    summary: (target) =>
      withProvider(target, async (provider, workingPath) =>
        summaryOutcome(
          target.repository,
          await provider.resolveChangeRequestForRef(workingPath, String(target.number)),
          target.number,
        ),
      ),
    detail: (target) =>
      withProvider(target, async (provider, workingPath) =>
        detailOutcome(
          target.repository,
          await provider.getChangeRequestDetails(workingPath, String(target.number)),
          target.number,
        ),
      ),
    runAction: (target, input) =>
      withProvider(target, async (provider, workingPath) => {
        if (input.action !== 'merge') {
          return failure('unsupported', `The ${cli} CLI driver cannot ${input.action} here.`)
        }
        const merged = await provider.mergeChangeRequest(
          workingPath,
          String(target.number),
          input.method,
          input.expectedHeadCommit,
        )
        return detailOutcome(target.repository, merged, target.number)
      }),
    create: (target, payload) =>
      withProvider(target, async (provider, workingPath) =>
        summaryOutcome(
          target.repository,
          await provider.openChangeRequest(workingPath, payload),
          null,
        ),
      ),
    checkout: (target) =>
      withProvider(target, async (provider, workingPath) => {
        const result = await provider.checkoutChangeRequest(workingPath, String(target.number))
        return result.ok ? { ok: true, value: { reference: result.reference } } : result
      }),
    findForBranch: (target, ref) =>
      withProvider(target, async (provider, workingPath) =>
        summaryOutcome(
          target.repository,
          await provider.resolveChangeRequestForRef(workingPath, ref),
          null,
        ),
      ),
    forkParent: (target) =>
      withProvider(target, async (provider, workingPath) => {
        const lookup = await provider.forkParent(workingPath)
        if (!lookup.ok) {
          return failure('unknown', `The ${cli} CLI could not say whether this is a fork.`)
        }
        return {
          ok: true,
          value: lookup.parent ? { found: true, parent: lookup.parent } : { found: false },
        }
      }),
    findForForkHead: (target, head) =>
      withProvider(target, async (provider, workingPath) =>
        summaryOutcome(
          target.repository,
          await provider.findChangeRequestForForkHead(workingPath, head),
          null,
        ),
      ),
  }
  return driver
}
