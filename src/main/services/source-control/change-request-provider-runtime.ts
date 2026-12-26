import { loadTanstackSource } from '../../adapters/source-control/tanstack-source-module/tanstack-source-module'
import { tanstackSourceCredentialFor } from './change-request-driver-credentials'
import { invalidateProviderCredential, resolveProviderCredential } from './provider-credential-host'
import { type ProviderTokenLogin, tokenLoginFor } from './provider-token-login'

/*
 * The TanStack Source driver of the Session Host (ADR 0109): its module loads on the first call
 * for the provider, or on the first TanStack Source token Settings checks, and is made once.
 */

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
