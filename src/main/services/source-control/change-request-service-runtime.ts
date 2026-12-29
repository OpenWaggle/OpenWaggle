import { sourceControlHostKey } from '@shared/types/source-control'
import type { GithubAccountReadOptions } from '../../adapters/source-control/github-change-requests/github-account-reads'
import {
  GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  type GithubChangeRequestsApi,
  type LazyChangeRequestService,
  type LazyGithubChangeRequestsOptions,
  lazyChangeRequestService,
  loadGithubChangeRequests,
} from '../../adapters/source-control/github-change-requests/github-change-requests-module'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestService, ChangeRequestServiceOptions } from './change-request-service'
import { readSourceControlCliHosts } from './cli-host-config'
import {
  type NameToken,
  type ResolveCredential,
  resolvedCredential,
  unwrappedCredential,
} from './change-request-provider-runtime'
import {
  loadGitlabDriver,
  loadTanstackSourceDriver,
  STANDALONE_CHANGE_REQUESTS,
  standaloneRefusal,
} from './change-request-provider-runtime'
import { reportChangeRequestNotice } from './found-change-request-listener'
import { invalidateProviderCredential, resolveProviderCredential } from './provider-credential-host'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'
import { sourceControlSettingsAccess } from './source-control-runtime'
import { rememberRepositoryAccount } from './working-tree-source-control'

/*
 * The process's one change-request service (ADR 0098, ADR 0109). GitHub and TanStack Source are
 * served by their API drivers, whose tokens come from the Provider credential resolver; GitLab by
 * its `glab api` driver, with glab's own sign-in. Each driver's module loads on its first call.
 * Checking a request out stays on the CLI port (no driver declares `checkout`):
 * `change-request-operations.ts` `checkoutChangeRequest`.
 */

let configured: LazyChangeRequestService | null = null
let liveGithub: Promise<ReturnType<GithubChangeRequestsApi['createGithubChangeRequests']>> | null =
  null

/** The GitHub driver's credential source over the Provider credential resolver. */
export function githubCredentialFor(
  resolve: ResolveCredential = resolveProviderCredential,
  nameToken: NameToken | null = null,
) {
  const credentialFor: LazyGithubChangeRequestsOptions['credentialFor'] = async (input) => {
    const credential = await resolvedCredential('github', input, resolve)
    if ('ok' in credential) return credential
    const { token, account } = await unwrappedCredential(credential, input.host, nameToken)
    return {
      ok: true,
      token,
      account,
      source: credential.source,
      ...(credential.environmentVariable === null
        ? {}
        : { environmentVariable: credential.environmentVariable }),
      ...(credential.fellBackFrom === null ? {} : { fellBackFrom: credential.fellBackFrom }),
    }
  }
  return credentialFor
}

/**
 * The gh accounts a GitHub read may try, and how the one that read a repository is remembered
 * for it, through the settings patch (ADR 0048).
 */
const LIVE_GITHUB_ACCOUNTS: GithubAccountReadOptions = {
  cliAccounts: async (host) => {
    const key = sourceControlHostKey(host)
    return (
      (await readSourceControlCliHosts()).github.find((entry) => entry.host === key)?.accounts ?? []
    )
  },
  rememberAccount: (repository, login) =>
    rememberRepositoryAccount(sourceControlSettingsAccess(), repository, login),
}

/** The live GitHub driver and token check, created once with the module; a failed load retries. */
function liveGithubChangeRequests() {
  liveGithub ??= STANDALONE_CHANGE_REQUESTS
    ? standaloneRefusal()
    : loadGithubChangeRequests().then(
        (api) =>
          api.createGithubChangeRequests({
            fetch: (url, init) => globalThis.fetch(url, init),
            credentialFor: githubCredentialFor(resolveProviderCredential, (host, token) =>
              tokenLoginFor(host, token, githubTokenLogin),
            ),
            // A revoked `gh` token is asked for again on the next request.
            onUnauthorized: (host, token) => invalidateProviderCredential(host, token),
            accounts: LIVE_GITHUB_ACCOUNTS,
          }),
        (error: unknown) => {
          liveGithub = null
          throw error
        },
      )
  return liveGithub
}

/**
 * The drivers of the Session Host: the GitHub API driver, and the TanStack Source and GitLab
 * drivers, each registered by its declared capabilities and loaded on its first call.
 */
export async function liveChangeRequestDrivers(api: GithubChangeRequestsApi) {
  const github = await liveGithubChangeRequests()
  const drivers: readonly ChangeRequestDriver[] = [
    github.driver,
    api.lazyTanstackSourceDriver(loadTanstackSourceDriver),
    api.lazyGitlabDriver(loadGitlabDriver),
  ]
  return drivers
}

/** The live GitHub issue driver, sharing the same GitHub API client and credential resolver. */
export async function liveGithubIssueDriver() {
  return (await liveGithubChangeRequests()).issueDriver
}

/** The account a GitHub token signs in as, or GitHub's refusal; one request, never the token. */
export async function githubTokenLogin(
  host: string,
  token: string,
): ReturnType<ProviderTokenLogin> {
  try {
    return await (await liveGithubChangeRequests()).tokenLogin(host, token)
  } catch {
    return { ok: false as const, message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE }
  }
}

/** Hands what the service reads and every change it reports to the linked-request follower. */
function followed(service: LazyChangeRequestService) {
  service.onRead((read) => reportChangeRequestNotice({ kind: 'read', read }))
  service.onAnyChange((change) => {
    // A read that changed, or a write that answered the request, was reported as a read already.
    if (change.reason === 'read-changed' || change.readReported === true) return
    reportChangeRequestNotice({
      kind: 'changed',
      change,
      readSummary: () => service.summary({ repository: change.repository, number: change.number }),
    })
  })
  return service
}

/** A service built in the change-request module, on its first call. */
function serviceFrom(
  options: (api: GithubChangeRequestsApi) => Promise<ChangeRequestServiceOptions>,
) {
  return followed(
    lazyChangeRequestService(async () => {
      const api = await loadGithubChangeRequests()
      const service: ChangeRequestService = api.createChangeRequestService(await options(api))
      return service
    }),
  )
}

/**
 * The process's service. A standalone command's answers unavailable to every call without loading
 * the change-request module (`STANDALONE_CHANGE_REQUESTS`).
 */
export function changeRequestService() {
  configured ??= STANDALONE_CHANGE_REQUESTS
    ? lazyChangeRequestService(standaloneRefusal)
    : serviceFrom(async (api) => ({ drivers: await liveChangeRequestDrivers(api) }))
  return configured
}

/**
 * Replace the drivers, in a test. The cache and every subscription start over, so call it before
 * anything subscribes. `null` returns to the live drivers on next use. `ttlMs: 0` makes every read
 * ask the driver, for a test about what a caller does with each answer.
 */
export function configureChangeRequestDrivers(
  drivers: readonly ChangeRequestDriver[] | null,
  options: { readonly ttlMs?: number } = {},
) {
  configured = drivers === null ? null : serviceFrom(async () => ({ ...options, drivers }))
}
