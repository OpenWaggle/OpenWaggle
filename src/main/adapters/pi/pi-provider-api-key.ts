import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { ProviderApiKeyAuthSource, ProviderAuthSource } from '@shared/types/llm'
import { createPiModelRuntime } from './pi-model-runtime'

function providerAuthSource(credentialType: string | undefined, hasConfiguredAuth: boolean) {
  if (credentialType === 'api_key') return 'api-key' as const
  if (credentialType === 'oauth') return 'oauth' as const
  const source: ProviderAuthSource = hasConfiguredAuth
    ? ('environment-or-custom' as const)
    : ('none' as const)
  return source
}

function providerApiKeyAuthSource(credentialType: string | undefined, hasConfiguredAuth: boolean) {
  if (credentialType === 'api_key') return 'api-key' as const
  if (credentialType) return 'none' as const
  const source: ProviderApiKeyAuthSource = hasConfiguredAuth
    ? ('environment-or-custom' as const)
    : ('none' as const)
  return source
}

/**
 * How a provider signs in, from its stored credential's type and whether Pi can sign in to it at
 * all (an environment variable or a custom provider's own key counts).
 */
export function piProviderCredentialState(
  credentialType: string | undefined,
  hasConfiguredAuth: boolean,
) {
  const source = providerAuthSource(credentialType, hasConfiguredAuth)
  const apiKeySource = providerApiKeyAuthSource(credentialType, hasConfiguredAuth)
  return {
    configured: source !== 'none',
    source,
    apiKeyConfigured: apiKeySource !== 'none',
    apiKeySource,
    oauthConnected: credentialType === 'oauth',
  }
}

/**
 * Whether a provider's stored credential is a subscription sign-in (OAuth, such as Sign in with
 * ChatGPT) rather than an API key. Pi can list a provider's whole API catalog for such a sign-in
 * though the account reaches only part of it (#584).
 */
export async function piProviderSignsInWithSubscription(
  modelRuntime: Pick<ModelRuntime, 'listCredentials'>,
  providerId: string,
) {
  const credential = (await modelRuntime.listCredentials()).find(
    (candidate) => candidate.providerId === providerId,
  )
  return piProviderCredentialState(credential?.type, credential !== undefined).oauthConnected
}

export async function setPiProviderApiKey(providerId: string, apiKey: string) {
  const provider = providerId.trim()
  if (!provider) {
    throw new Error('Provider is required')
  }

  const modelRuntime = await createPiModelRuntime()
  const trimmedKey = apiKey.trim()
  if (trimmedKey) {
    await modelRuntime.login(provider, 'api_key', {
      notify() {},
      prompt: async () => trimmedKey,
    })
  } else {
    await modelRuntime.logout(provider)
  }
  // The answer, read from the files this runtime just wrote, without loading any extension.
  const credentials = await modelRuntime.listCredentials()
  return piProviderCredentialState(
    credentials.find((credential) => credential.providerId === provider)?.type,
    modelRuntime.getProviderAuthStatus(provider).configured,
  )
}
