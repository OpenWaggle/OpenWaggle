import { homeDirectory } from '../../adapters/platform/platform-info'
import { runCli } from '../../adapters/source-control/cli-runner'
import { loadGitlab } from '../../adapters/source-control/gitlab-module/gitlab-module'
import { loadTanstackSource } from '../../adapters/source-control/tanstack-source-module/tanstack-source-module'
import { createLogger } from '../../logger'
import { invalidateProviderCredential, resolveProviderCredential } from './provider-credential-host'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import * as Redacted from 'effect/Redacted'
import type {
  ProviderCredential,
  ProviderCredentialRequest,
  ProviderCredentialResult,
} from './provider-credential'

/*
 * The TanStack Source and GitLab drivers of the Session Host (ADR 0109). Each module loads on the
 * first call for its provider (TanStack Source's also on the first token Settings checks) and its
 * driver is made once; a failed load is tried again on next use.
 */

const logger = createLogger('change-request-provider-runtime')

/** Set by the build (`main-lazy-module-define.ts`): true in the standalone commands' bundle. */
declare const __OW_STANDALONE_COMMANDS__: boolean | undefined

/**
 * A standalone command (`cli-main.js`, ADR 0095) never reads a pull or merge request: `run`,
 * `sessions` and `hive` hand their work to the Session Host. Its bundle loads no driver, so the
 * build leaves every driver's loading, peers and credential wiring out of it.
 */
export const STANDALONE_CHANGE_REQUESTS =
  typeof __OW_STANDALONE_COMMANDS__ !== 'undefined' && __OW_STANDALONE_COMMANDS__

/** Why a standalone command's driver load fails; each caller then answers unavailable. */
export const STANDALONE_CHANGE_REQUESTS_REFUSAL =
  'A standalone openwaggle command reads no pull or merge requests; the Session Host does.'

/** The rejection a standalone command's driver load answers. */
export function standaloneRefusal<T>() {
  return Promise.reject<T>(new Error(STANDALONE_CHANGE_REQUESTS_REFUSAL))
}

/** What a TanStack Source call answers when its module cannot be loaded. */
export const TANSTACK_SOURCE_UNAVAILABLE =
  'OpenWaggle could not load its TanStack Source support. Reinstall OpenWaggle if this keeps happening.'

type TanstackSourceChangeRequests = ReturnType<
  Awaited<ReturnType<typeof loadTanstackSource>>['createTanstackSourceChangeRequests']
>

let liveTanstackSource: Promise<TanstackSourceChangeRequests> | null = null

/** The live TanStack Source driver and token check; a failed load is tried again on next use. */
function liveTanstackSourceChangeRequests() {
  liveTanstackSource ??= STANDALONE_CHANGE_REQUESTS
    ? standaloneRefusal()
    : loadTanstackSource().then(
        (api) =>
          api.createTanstackSourceChangeRequests({
            fetch: (url, init) => globalThis.fetch(url, init),
            credentialFor: tanstackSourceCredentialFor(resolveProviderCredential, (host, token) =>
              tokenLoginFor(host, token, tanstackSourceTokenLogin),
            ),
            // A revoked `src` token is asked for again on the next request.
            onUnauthorized: (host, token) => invalidateProviderCredential(host, token),
          }),
        (error: unknown) => {
          liveTanstackSource = null
          throw error
        },
      )
  return liveTanstackSource
}

/** The TanStack Source driver, for the registry's proxy to load on its first call. */
export async function loadTanstackSourceDriver() {
  return (await liveTanstackSourceChangeRequests()).driver
}

/** The TanStack Source issue driver, loaded lazily with the same client. */
export async function loadTanstackSourceIssueDriver() {
  return (await liveTanstackSourceChangeRequests()).issueDriver
}

/** The account a TanStack Source token signs in as (`GET /api/v1/user`), or the host's refusal. */
export async function tanstackSourceTokenLogin(
  host: string,
  token: string,
): ReturnType<ProviderTokenLogin> {
  try {
    return await (await liveTanstackSourceChangeRequests()).tokenLogin(host, token)
  } catch {
    return { ok: false as const, message: TANSTACK_SOURCE_UNAVAILABLE }
  }
}

/**
 * `glab` for the GitLab driver: the source-control CLI environment (no token variable, so the
 * sign-in is glab's own), a body on standard input, an output bound, the CLI runner's 60 s limit.
 * Never throws.
 */
export async function runGlab(
  args: readonly string[],
  options: { readonly input?: string; readonly cwd?: string; readonly maxBuffer?: number } = {},
) {
  try {
    const { cwd, ...rest } = options
    return await runCli('glab', args, cwd ?? homeDirectory(), rest)
  } catch (error) {
    logger.warn('glab did not run', { error })
    return { stdout: '', stderr: 'glab did not run.', code: 1, missing: false }
  }
}

type GitlabChangeRequests = ReturnType<
  Awaited<ReturnType<typeof loadGitlab>>['createGitlabChangeRequests']
>

let liveGitlab: Promise<GitlabChangeRequests> | null = null

/** The GitLab driver, for the registry's proxy to load on its first call. */
export async function loadGitlabDriver() {
  liveGitlab ??= STANDALONE_CHANGE_REQUESTS
    ? standaloneRefusal()
    : loadGitlab().then(
        (api) => api.createGitlabChangeRequests({ glab: runGlab }),
        (error: unknown) => {
          liveGitlab = null
          throw error
        },
      )
  return (await liveGitlab).driver
}

export async function loadGitlabIssueDriver() {
  liveGitlab ??= STANDALONE_CHANGE_REQUESTS
    ? standaloneRefusal()
    : loadGitlab().then(
        (api) => api.createGitlabChangeRequests({ glab: runGlab }),
        (error: unknown) => {
          liveGitlab = null
          throw error
        },
      )
  return (await liveGitlab).issueDriver
}

/*
 * The API drivers' credential sources over the Provider credential resolver (ADR 0098). The token
 * leaves its `Redacted` wrapper only here, on its way to the request; a resolver failure keeps its
 * message (which names the source and account it tried) and its attention. A saved or environment
 * token names no account, so `nameToken` learns it (once per token), and a read never fails for
 * want of it.
 */

export type ResolveCredential = (
  request: ProviderCredentialRequest,
) => Promise<ProviderCredentialResult>

/** The account a saved or environment token signs in as, or null when it cannot be learned. */
export type NameToken = (host: string, token: string) => Promise<string | null>

/** What every API driver asks the resolver with. */
export interface DriverCredentialInput {
  readonly host: string
  readonly repository: SourceControlRepositoryIdentity | null
  readonly operation: 'read' | 'write'
  readonly account?: string
}

/** The resolver's answer for `provider`: the credential, or the failure a driver passes on. */
export async function resolvedCredential(
  provider: ProviderCredentialRequest['provider'],
  input: DriverCredentialInput,
  resolve: ResolveCredential,
) {
  const result = await resolve({
    provider,
    host: input.host,
    operation: input.operation,
    ...(input.repository === null
      ? {}
      : { repository: `${input.repository.owner}/${input.repository.repository}` }),
    ...(input.account === undefined ? {} : { account: input.account }),
  })
  if (result.ok) return result.credential
  const failure: ChangeRequestFailure = {
    ok: false,
    code: result.code,
    message: result.message,
    ...(result.attention === undefined ? {} : { attention: result.attention }),
  }
  return failure
}

/** The token, unwrapped, and the account it signs in as when that can be learned. */
export async function unwrappedCredential(
  credential: ProviderCredential,
  host: string,
  nameToken: NameToken | null,
) {
  const token = Redacted.value(credential.token)
  const account =
    credential.account ??
    (credential.source === 'cli' || nameToken === null
      ? null
      : await nameToken(host, token).catch(() => null))
  return { token, account }
}

/** The TanStack Source driver's credential source. Only `SRC_TOKEN` is an environment token. */
export function tanstackSourceCredentialFor(
  resolve: ResolveCredential = resolveProviderCredential,
  nameToken: NameToken | null = null,
) {
  return async (input: Omit<DriverCredentialInput, 'account'>) => {
    const credential = await resolvedCredential('tanstack-source', input, resolve)
    if ('ok' in credential) return credential
    const { token, account } = await unwrappedCredential(credential, input.host, nameToken)
    return {
      ok: true as const,
      token,
      account,
      source: credential.source,
      ...(credential.environmentVariable === 'SRC_TOKEN'
        ? { environmentVariable: 'SRC_TOKEN' as const }
        : {}),
      ...(credential.fellBackFrom === null ? {} : { fellBackFrom: credential.fellBackFrom }),
    }
  }
}
