import type { SourceControlFailure } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import type {
  ProviderCredential,
  ProviderCredentialFailure,
  ProviderCredentialResult,
} from './provider-credential'

/* The two answers of the Provider credential resolver (ADR 0098), shared by its sources. */

export function failure(
  code: SourceControlFailure['code'],
  message: string,
  tried: Pick<ProviderCredentialFailure, 'source' | 'account' | 'attention'>,
) {
  const result: ProviderCredentialFailure = {
    ok: false,
    code,
    message,
    source: tried.source,
    account: tried.account,
    ...(tried.attention === undefined ? {} : { attention: tried.attention }),
  }
  return result
}

export function success(credential: Omit<ProviderCredential, 'token'>, token: string) {
  const result: ProviderCredentialResult = {
    ok: true,
    credential: { ...credential, token: Redacted.make(token) },
  }
  return result
}
