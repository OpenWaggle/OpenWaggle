import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import * as Redacted from 'effect/Redacted'
import type {
  ProviderCredential,
  ProviderCredentialRequest,
  ProviderCredentialResult,
} from './provider-credential'
import { resolveProviderCredential } from './provider-credential-host'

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
    }
  }
}
