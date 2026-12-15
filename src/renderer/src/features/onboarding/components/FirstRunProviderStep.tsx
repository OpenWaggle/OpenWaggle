import type { ProviderInfo } from '@shared/types/llm'
import { Link } from '@tanstack/react-router'
import { OllamaIcon } from '@/features/providers/components'
import { OAuthProviderRow } from '@/features/settings'
import { Button } from '@/shared/ui/Button'
import { useOllamaConnection } from '../hooks/useOllamaConnection'
import {
  FIRST_RUN_API_KEY_ORDER,
  FIRST_RUN_API_KEY_PROVIDER_LIMIT,
  FIRST_RUN_SUBSCRIPTION_ORDER,
  orderProviders,
} from '../lib/first-run-model'
import { FirstRunApiKeyRow } from './FirstRunApiKeyRow'

const GROUP_HEADING_CLASS = 'text-xs font-medium text-text-secondary'
const GROUP_LIST_CLASS = 'overflow-hidden rounded-md border border-border bg-bg'

function subscriptionProviders(providers: readonly ProviderInfo[]) {
  const signIn = providers.filter((provider) => provider.auth.supportsOAuth)
  return orderProviders(signIn, FIRST_RUN_SUBSCRIPTION_ORDER).slice(
    0,
    FIRST_RUN_SUBSCRIPTION_ORDER.length,
  )
}

function apiKeyProviders(providers: readonly ProviderInfo[]) {
  const withKeys = providers.filter(
    (provider) => provider.auth.supportsApiKey && provider.apiKeyManagementUrl !== undefined,
  )
  return orderProviders(withKeys, FIRST_RUN_API_KEY_ORDER).slice(
    0,
    FIRST_RUN_API_KEY_PROVIDER_LIMIT,
  )
}

/** A local Ollama the probe found: connected in one click, or how to give it a model. */
function OllamaOffer() {
  const ollama = useOllamaConnection()
  if (!ollama.running) return null
  const modelCount = ollama.models.length

  return (
    <div className="flex flex-col gap-1.5">
      <h4 className={GROUP_HEADING_CLASS}>Found on this computer</h4>
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-border bg-bg px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-2 text-xs text-text-primary">
          <OllamaIcon className="size-3.5 shrink-0 text-text-tertiary" />
          <span className="truncate">
            <span className="font-medium">Ollama</span>
            <span className="text-text-tertiary">
              {modelCount > 0 ? (
                ` is running with ${modelCount} ${modelCount === 1 ? 'model' : 'models'}`
              ) : (
                <>
                  {' is running with no chat models. Pull one with '}
                  <code className="font-mono">ollama pull</code>.
                </>
              )}
            </span>
          </span>
        </span>
        {modelCount > 0 ? (
          <Button
            variant="accent"
            size="xs"
            radius="md"
            disabled={ollama.connecting}
            onClick={ollama.connect}
          >
            {ollama.connecting ? 'Connecting…' : 'Connect Ollama'}
          </Button>
        ) : null}
      </div>
      {ollama.failure ? (
        <p role="alert" className="text-xs text-error-text">
          {ollama.failure}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Step 1 while no provider can run a model: a subscription sign-in first, then a local Ollama,
 * then an API key with a link to where each provider makes them. Every row uses the same flows as
 * Settings > Connections, which lists every provider.
 */
export function FirstRunProviderStep({
  providers,
  loading,
}: {
  readonly providers: readonly ProviderInfo[]
  readonly loading: boolean
}) {
  if (loading && providers.length === 0) {
    return <p className="text-xs text-text-tertiary">Looking for providers…</p>
  }
  const subscriptions = subscriptionProviders(providers)
  const keys = apiKeyProviders(providers)

  return (
    <div className="flex flex-col gap-3">
      {subscriptions.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className={GROUP_HEADING_CLASS}>Sign in with a subscription you already have</h4>
          <div className={GROUP_LIST_CLASS}>
            {subscriptions.map((provider, index) => (
              <OAuthProviderRow
                key={provider.provider}
                providerInfo={provider}
                isLast={index === subscriptions.length - 1}
              />
            ))}
          </div>
        </div>
      ) : null}
      <OllamaOffer />
      {keys.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className={GROUP_HEADING_CLASS}>Or use an API key</h4>
          <ul className={GROUP_LIST_CLASS}>
            {keys.map((provider) => (
              <FirstRunApiKeyRow key={provider.provider} providerInfo={provider} />
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-xs text-text-tertiary">
        Every other provider is in{' '}
        <Link
          to="/settings/$tab"
          params={{ tab: 'connections' }}
          className="font-medium text-accent hover:underline"
        >
          Settings › Connections
        </Link>
        .
      </p>
    </div>
  )
}
