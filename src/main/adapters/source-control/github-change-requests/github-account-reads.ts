import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
} from '@shared/types/change-request-driver'
import { sourceControlRepositoryKey } from '@shared/types/source-control'
import { createLogger } from '../../../logger'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { GithubApiClient } from '../github-api/github-api-client'
import type { GithubApiFailure } from '../github-api/github-api-failure'
import type { GithubCredential, GithubCredentialFor } from '../github-driver/github-driver-context'
import { driverFailure } from '../change-request-driver-support'

/*
 * ADR 0048 on the GitHub API path: a read the gh account cannot see the repository for is tried
 * again as each other account gh holds for the host, with that account's own token and for that
 * one read; gh's active account is never switched. The account that read the repository is
 * remembered for it, so a later write goes out as that account. A write is never tried again, and
 * a token saved in Settings or set in the environment is host-wide, so it is never part of this.
 * The driver knows nothing of it: each attempt is a driver bound to one account's credential.
 */

const logger = createLogger('github-change-request-accounts')

/** One account gh holds for a host. */
export interface GithubCliAccount {
  readonly login: string
  readonly active: boolean
}

export interface GithubAccountReadOptions {
  /** The accounts gh holds for a host; none when gh holds none or cannot be read. */
  readonly cliAccounts: (host: string) => Promise<readonly GithubCliAccount[]>
  /**
   * Remembers `login` as the account of `repository` when it is not already. The read never
   * waits for it, and its failure is only logged.
   */
  readonly rememberAccount: (
    repository: SourceControlRepositoryIdentity,
    login: string,
  ) => Promise<void>
}

/** A driver over one credential source and one client. */
export type GithubDriverFor = (
  credentialFor: GithubCredentialFor,
  client: GithubApiClient,
) => ChangeRequestDriver

/** Repositories whose account was handed to `rememberAccount` lately, so a poll does not repeat it. */
const REMEMBERED_LIMIT = 256

interface Attempt<T> {
  readonly outcome: ChangeRequestOutcome<T>
  /** The credential the read used; null when the resolver gave none. */
  readonly used: GithubCredential | null
  /** GitHub refused for a reason another account does not change (SAML SSO, token lifetime). */
  readonly policyRefusal: boolean
  /** GitHub itself answered not found or forbidden, as it does for what an account cannot see. */
  readonly hostRefusal: boolean
}

/** A client that tells `onFailure` of each failure it answers, for one attempt. */
function observedClient(client: GithubApiClient, onFailure: (failure: GithubApiFailure) => void) {
  const observed: GithubApiClient = {
    ...client,
    graphql: async (auth, request) => {
      const result = await client.graphql(auth, request)
      const failure = result.ok ? result.value.forbidden : result.failure
      if (failure !== null) onFailure(failure)
      return result
    },
    rest: async (auth, request) => {
      const result = await client.rest(auth, request)
      if (!result.ok) onFailure(result.failure)
      return result
    },
    restText: async (auth, request) => {
      const result = await client.restText(auth, request)
      if (!result.ok) onFailure(result.failure)
      return result
    },
  }
  return observed
}

/**
 * Whether an answer says only that this account cannot see the repository. Rate limits, network
 * failures, a revoked token and an organization's SSO or token policy are not: another account
 * would only multiply them.
 */
function cannotSee<T>(attempt: Attempt<T>) {
  const { outcome } = attempt
  if (outcome.ok || attempt.policyRefusal) return false
  if (outcome.code !== 'not-found' && outcome.code !== 'forbidden') return false
  // The driver also answers not found for a file outside the diff or an unknown check, which no
  // other account finds either: only GitHub's own refusal, or a repository it hid, moves on.
  return attempt.hostRefusal || outcome.attention?.kind === 'no-account-access'
}

/** The last failure, naming every account tried when it offers to sign in with another. */
function triedEvery<T>(outcome: ChangeRequestOutcome<T>, tried: readonly string[]) {
  if (outcome.ok || outcome.attention?.kind !== 'no-account-access') return outcome
  const failure: ChangeRequestFailure = {
    ...outcome,
    attention: { ...outcome.attention, accounts: [...tried] },
  }
  return failure
}

/**
 * Every member of the driver the retrying driver hands to the plain driver unchanged: what is not
 * a call, the host-wide read, and every write. Every other member is a read of one repository and
 * must be in `RepositoryReads`, so a read added to the driver contract fails to compile until it
 * is retried as the other accounts too, or named here.
 */
type PassedThrough =
  | 'id'
  | 'capabilities'
  | 'cachesReads'
  | 'needsCheckout'
  | 'listInvolvingViewer'
  | 'listRepositories'
  | 'subscribeEvents'
  | 'rerunChecks'
  | 'approveWorkflowRuns'
  | 'setViewedFiles'
  | 'runAction'
  | 'update'
  | 'comment'
  | 'updateComment'
  | 'replyToThread'
  | 'setThreadResolved'
  | 'setReaction'
  | 'submitReview'
  | 'setReviewers'
  | 'setLabels'
  | 'create'
  | 'checkout'
  | 'listRepositoryOwners'
  | 'createRepository'

type RepositoryReads = Required<
  Pick<ChangeRequestDriver, Exclude<keyof ChangeRequestDriver, PassedThrough>>
>

function missing() {
  return driverFailure('unknown', 'The GitHub driver has no such read.')
}

/**
 * The GitHub driver with ADR 0048's account handling for reads of one repository. Host-wide reads
 * and every write go to the plain driver, whose credential is the resolver's own choice.
 */
export function createAccountRetryingDriver(input: {
  readonly credentialFor: GithubCredentialFor
  readonly client: GithubApiClient
  readonly driverFor: GithubDriverFor
  readonly accounts: GithubAccountReadOptions
}) {
  const { credentialFor, client, driverFor, accounts } = input
  const plain = driverFor(credentialFor, client)
  const handedOver = new Map<string, string>()

  async function attempt<T>(
    account: string | undefined,
    call: (driver: ChangeRequestDriver) => Promise<ChangeRequestOutcome<T>> | undefined,
  ) {
    const seen: { used: GithubCredential | null; policyRefusal: boolean; hostRefusal: boolean } = {
      used: null,
      policyRefusal: false,
      hostRefusal: false,
    }
    const pinned: GithubCredentialFor = async (request) => {
      const answer = await credentialFor(account === undefined ? request : { ...request, account })
      if (answer.ok) seen.used = answer
      return answer
    }
    const watched = observedClient(client, (failure) => {
      if (failure.kind === 'forbidden' && failure.reason !== 'permission') {
        seen.policyRefusal = true
      }
      if (failure.kind === 'forbidden' || failure.kind === 'not-found') seen.hostRefusal = true
    })
    const outcome = (await call(driverFor(pinned, watched))) ?? missing()
    const result: Attempt<T> = { outcome, ...seen }
    return result
  }

  /** Hands the account that read the repository over to be remembered, off the read's path. */
  function remember(repository: SourceControlRepositoryIdentity, used: GithubCredential) {
    // A read on the active account in place of a remembered one with no gh token keeps the pick.
    if (used.account === null || used.fellBackFrom !== undefined) return
    const key = sourceControlRepositoryKey(repository)
    if (handedOver.get(key) === used.account) return
    handedOver.delete(key)
    handedOver.set(key, used.account)
    while (handedOver.size > REMEMBERED_LIMIT) {
      const oldest = handedOver.keys().next()
      if (oldest.done) break
      handedOver.delete(oldest.value)
    }
    void accounts.rememberAccount(repository, used.account).catch((error: unknown) => {
      handedOver.delete(key)
      logger.warn('Could not remember the GitHub account for a repository', {
        host: repository.host,
        error: error instanceof Error ? error.name : 'unknown',
      })
    })
  }

  async function readAs<T>(
    target: ChangeRequestRepositoryTarget,
    call: (driver: ChangeRequestDriver) => Promise<ChangeRequestOutcome<T>> | undefined,
  ) {
    const first = await attempt(undefined, call)
    // A read that prepares a write uses the write's account; a token is not a gh account.
    if (target.preparesWrite === true || first.used?.source !== 'cli') return first.outcome
    const { repository } = target
    if (!cannotSee(first)) {
      if (first.outcome.ok) remember(repository, first.used)
      return first.outcome
    }
    const held = await accounts.cliAccounts(repository.host).catch(() => [])
    const firstLogin = first.used.account ?? held.find((account) => account.active)?.login ?? null
    const tried = firstLogin === null ? [] : [firstLogin]
    // The active account first, then the rest in gh's order; at most one attempt per account.
    const others = [...held]
      .sort((left, right) => Number(right.active) - Number(left.active))
      .filter((account) => account.login !== firstLogin)
    let last = first.outcome
    for (const account of others) {
      const next = await attempt(account.login, call)
      // gh gave no token for this account: it is not one that was tried.
      if (next.used === null) continue
      if (next.used.source !== 'cli') return next.outcome
      tried.push(account.login)
      last = next.outcome
      if (cannotSee(next)) continue
      if (next.outcome.ok) remember(repository, next.used)
      return next.outcome
    }
    return triedEvery(last, tried)
  }

  const reads: RepositoryReads = {
    viewer: (target) => readAs(target, (each) => each.viewer(target)),
    list: (request) => readAs(request.target, (each) => each.list(request)),
    summary: (target) => readAs(target, (each) => each.summary(target)),
    detail: (target) => readAs(target, (each) => each.detail(target)),
    activity: (target) => readAs(target, (each) => each.activity?.(target)),
    checks: (target) => readAs(target, (each) => each.checks?.(target)),
    checkLogs: (target, request) => readAs(target, (each) => each.checkLogs?.(target, request)),
    diffFiles: (target, cursor) => readAs(target, (each) => each.diffFiles?.(target, cursor)),
    filePatch: (target, file) => readAs(target, (each) => each.filePatch?.(target, file)),
    fileContents: (target, file) => readAs(target, (each) => each.fileContents?.(target, file)),
    viewedFiles: (target) => readAs(target, (each) => each.viewedFiles?.(target)),
    permissions: (target) => readAs(target, (each) => each.permissions?.(target)),
    reviewerCandidates: (target, query) =>
      readAs(target, (each) => each.reviewerCandidates?.(target, query)),
    labelCandidates: (target) => readAs(target, (each) => each.labelCandidates?.(target)),
    defaultBranch: (target) => readAs(target, (each) => each.defaultBranch?.(target)),
    findForBranch: (target, ref) => readAs(target, (each) => each.findForBranch?.(target, ref)),
    forkParent: (target) => readAs(target, (each) => each.forkParent?.(target)),
    findForForkHead: (target, head) =>
      readAs(target, (each) => each.findForForkHead?.(target, head)),
    diffFilesAtCommit: (target, request) =>
      readAs(target, (each) => each.diffFilesAtCommit?.(target, request)),
    filePatchAtCommit: (target, request) =>
      readAs(target, (each) => each.filePatchAtCommit?.(target, request)),
    image: (target, request) => readAs(target, (each) => each.image?.(target, request)),
    commits: (target, cursor) => readAs(target, (each) => each.commits?.(target, cursor)),
  }
  const driver: ChangeRequestDriver = { ...plain, ...reads }
  return driver
}
