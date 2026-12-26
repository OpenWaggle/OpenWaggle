import { homeDirectory } from '../../adapters/platform/platform-info'
import { runCli } from '../../adapters/source-control/cli-runner'
import { loadGitlab } from '../../adapters/source-control/gitlab-module/gitlab-module'
import { loadTanstackSource } from '../../adapters/source-control/tanstack-source-module/tanstack-source-module'
import { createLogger } from '../../logger'
import { tanstackSourceCredentialFor } from './change-request-driver-credentials'
import { invalidateProviderCredential, resolveProviderCredential } from './provider-credential-host'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'

/*
 * The TanStack Source and GitLab drivers of the Session Host (ADR 0109). Each module loads on the
 * first call for its provider (TanStack Source's also on the first token Settings checks) and its
 * driver is made once; a failed load is tried again on next use.
 */

const logger = createLogger('change-request-provider-runtime')

/** What a TanStack Source call answers when its module cannot be loaded. */
export const TANSTACK_SOURCE_UNAVAILABLE =
  'OpenWaggle could not load its TanStack Source support. Reinstall OpenWaggle if this keeps happening.'

type TanstackSourceChangeRequests = ReturnType<
  Awaited<ReturnType<typeof loadTanstackSource>>['createTanstackSourceChangeRequests']
>

let liveTanstackSource: Promise<TanstackSourceChangeRequests> | null = null

/** The live TanStack Source driver and token check; a failed load is tried again on next use. */
function liveTanstackSourceChangeRequests() {
  liveTanstackSource ??= loadTanstackSource().then(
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
 * sign-in is glab's own), a body on standard input, the CLI runner's 60 s limit. Never throws.
 */
export async function runGlab(
  args: readonly string[],
  options: { readonly input?: string; readonly cwd?: string } = {},
) {
  try {
    return await runCli('glab', args, options.cwd ?? homeDirectory(), {
      ...(options.input === undefined ? {} : { input: options.input }),
    })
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
  liveGitlab ??= loadGitlab().then(
    (api) => api.createGitlabChangeRequests({ glab: runGlab }),
    (error: unknown) => {
      liveGitlab = null
      throw error
    },
  )
  return (await liveGitlab).driver
}
