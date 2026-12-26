import type { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { sourceControlHostKey } from '@shared/types/source-control'
import * as Redacted from 'effect/Redacted'
import type { GithubAccountReadOptions } from '../../adapters/source-control/github-change-requests/github-account-reads'
import {
  GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  type GithubChangeRequestsApi,
  type LazyChangeRequestService,
  type LazyGithubChangeRequestsOptions,
  lazyChangeRequestService,
  loadGithubChangeRequests,
} from '../../adapters/source-control/github-change-requests/github-change-requests-module'
import { createTanstackSourceTokenLogin } from '../../adapters/source-control/tanstack-source-token-login'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestService, ChangeRequestServiceOptions } from './change-request-service'
import { readSourceControlCliHosts } from './cli-host-config'
import { reportChangeRequestNotice } from './found-change-request-listener'
import type { ProviderCredentialRequest, ProviderCredentialResult } from './provider-credential'
import { invalidateProviderCredential, resolveProviderCredential } from './provider-credential-host'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'
import { sourceControlSettingsAccess } from './source-control-runtime'
import {
  rememberingProviderForRepository,
  rememberRepositoryAccount,
} from './working-tree-source-control'

/*
 * The process's one change-request service (ADR 0098). GitHub is served by the GitHub API driver,
 * whose token comes from the Provider credential resolver and whose module loads on its first
 * call; GitLab by its CLI adapter, bound per call to the Provider account remembered for the
 * repository. Checking a request out stays on the CLI port for both (the API driver has no
 * checkout): `change-request-operations.ts` `checkoutChangeRequest`.
 */

let configured: LazyChangeRequestService | null = null
let liveGithub: Promise<ReturnType<GithubChangeRequestsApi['createGithubChangeRequests']>> | null =
  null

/** The CLI adapter of one provider as a change-request driver. */
function legacyCliDriver(
  api: GithubChangeRequestsApi,
  id: (typeof SOURCE_CONTROL_PROVIDER_IDS)[number],
) {
  return api.createLegacyCliChangeRequestDriver(id, (repository) =>
    rememberingProviderForRepository(repository, sourceControlSettingsAccess()),
  )
}

type ResolveCredential = (request: ProviderCredentialRequest) => Promise<ProviderCredentialResult>

/** The account a saved or environment token signs in as, or null when it cannot be learned. */
type NameToken = (host: string, token: string) => Promise<string | null>

/**
 * The GitHub driver's credential source over the Provider credential resolver. The token leaves
 * its `Redacted` wrapper only here, on its way to the request; a resolver failure keeps its
 * message (which names the source and account it tried) and its attention. A saved or
 * environment token names no account, so `nameToken` learns it (once per token), and a read
 * never fails for want of it.
 */
export function githubCredentialFor(
  resolve: ResolveCredential = resolveProviderCredential,
  nameToken: NameToken | null = null,
) {
  const credentialFor: LazyGithubChangeRequestsOptions['credentialFor'] = async (input) => {
    const result = await resolve({
      provider: 'github',
      host: input.host,
      operation: input.operation,
      ...(input.repository === null
        ? {}
        : { repository: `${input.repository.owner}/${input.repository.repository}` }),
      ...(input.account === undefined ? {} : { account: input.account }),
    })
    if (!result.ok) {
      const failure: ChangeRequestFailure = {
        ok: false,
        code: result.code,
        message: result.message,
        ...(result.attention === undefined ? {} : { attention: result.attention }),
      }
      return failure
    }
    const { credential } = result
    const token = Redacted.value(credential.token)
    const account =
      credential.account ??
      (credential.source === 'cli' || nameToken === null
        ? null
        : await nameToken(input.host, token).catch(() => null))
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
  liveGithub ??= loadGithubChangeRequests().then(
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

/** The drivers of the Session Host: the GitHub API driver and the glab CLI driver. */
export async function liveChangeRequestDrivers(api: GithubChangeRequestsApi) {
  const github = await liveGithubChangeRequests()
  const drivers: readonly ChangeRequestDriver[] = [github.driver, legacyCliDriver(api, 'gitlab')]
  return drivers
}

/** The account a TanStack Source token signs in as (`GET /api/v1/user`), or the host's refusal. */
export const tanstackSourceTokenLogin = createTanstackSourceTokenLogin((url, init) =>
  globalThis.fetch(url, init),
)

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

export function changeRequestService() {
  configured ??= serviceFrom(async (api) => ({ drivers: await liveChangeRequestDrivers(api) }))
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
