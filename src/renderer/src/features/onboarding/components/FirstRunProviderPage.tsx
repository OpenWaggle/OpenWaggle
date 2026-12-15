import type { ProviderInfo } from '@shared/types/llm'
import { ChevronLeft, ChevronRight, CircleCheck, Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { OAuthProviderRow } from '@/features/settings/components'
import { OllamaIcon } from '@/features/providers/components'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { useFirstRunModel } from '../hooks/useFirstRunModel'
import { useOllamaConnection } from '../hooks/useOllamaConnection'
import {
  FIRST_RUN_API_KEY_ORDER,
  FIRST_RUN_API_KEY_PROVIDER_LIMIT,
  FIRST_RUN_SUBSCRIPTION_ORDER,
  orderProviders,
  providerMatchesSearch,
} from '../lib/first-run-model'
import { FirstRunApiKeyRow } from './FirstRunApiKeyRow'

/** Pi's id for a local Ollama, as Connect Ollama writes it to `models.json`. */
const OLLAMA_PROVIDER = 'ollama'

const GROUP_HEADING_CLASS = 'text-xs font-medium text-text-secondary'
const GROUP_LIST_CLASS = 'overflow-hidden rounded-md border border-border bg-bg'

type FirstRunModel = ReturnType<typeof useFirstRunModel>

/** A link to Settings › Connections that also ends the first run, made by the eager caller. */
export type SettingsLink = (label: ReactNode) => ReactNode

function subscriptionProviders(providers: readonly ProviderInfo[]) {
  const signIn = providers.filter((provider) => provider.auth.supportsOAuth)
  return orderProviders(signIn, FIRST_RUN_SUBSCRIPTION_ORDER).slice(
    0,
    FIRST_RUN_SUBSCRIPTION_ORDER.length,
  )
}

function suggestedApiKeyProviders(providers: readonly ProviderInfo[]) {
  const withKeys = providers.filter(
    (provider) => provider.auth.supportsApiKey && provider.apiKeyManagementUrl !== undefined,
  )
  return orderProviders(withKeys, FIRST_RUN_API_KEY_ORDER).slice(
    0,
    FIRST_RUN_API_KEY_PROVIDER_LIMIT,
  )
}

function ProviderGroup({
  title,
  children,
}: {
  readonly title: string
  readonly children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className={GROUP_HEADING_CLASS}>{title}</h3>
      {children}
    </div>
  )
}

function SignInRows({ providers }: { readonly providers: readonly ProviderInfo[] }) {
  return (
    <div className={GROUP_LIST_CLASS}>
      {providers.map((provider, index) => (
        <OAuthProviderRow
          key={provider.provider}
          providerInfo={provider}
          isLast={index === providers.length - 1}
        />
      ))}
    </div>
  )
}

function ApiKeyRows({ providers }: { readonly providers: readonly ProviderInfo[] }) {
  return (
    <ul className={GROUP_LIST_CLASS}>
      {providers.map((provider) => (
        <FirstRunApiKeyRow key={provider.provider} providerInfo={provider} />
      ))}
    </ul>
  )
}

/** A local Ollama the probe found and Pi does not list yet: connected in one click. */
function OllamaOffer() {
  const ollama = useOllamaConnection()
  if (!ollama.running) return null
  const modelCount = ollama.models.length

  return (
    <ProviderGroup title="Found on this computer">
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
    </ProviderGroup>
  )
}

/** The model the first page settled on, or why a connected provider has none to run. */
function ModelStatus({
  setup,
  settingsLink,
}: {
  readonly setup: FirstRunModel
  readonly settingsLink: SettingsLink
}) {
  if (setup.model) {
    return (
      <p
        role="status"
        className="flex items-start gap-2 rounded-md border border-success/25 bg-success/6 px-3 py-2 text-xs text-text-secondary"
      >
        <CircleCheck className="mt-px size-3.5 shrink-0 text-success" />
        <span>
          <span className="font-medium text-text-primary">
            Connected: {setup.model.providerName}.
          </span>{' '}
          New sessions use {setup.model.name}; change it any time in the model picker.
        </span>
      </p>
    )
  }
  if (setup.providerConnected && !setup.settling) {
    return (
      <p className="text-xs text-text-tertiary">
        A provider is connected, but none of its models is enabled. Turn one on in{' '}
        {settingsLink('Settings › Connections')}.
      </p>
    )
  }
  return null
}

/** Every provider Pi reports, by how it connects, narrowed by a search. */
function AllProviders({
  providers,
  settingsLink,
}: {
  readonly providers: readonly ProviderInfo[]
  readonly settingsLink: SettingsLink
}) {
  const [search, setSearch] = useState('')
  const matching = providers.filter((provider) => providerMatchesSearch(provider, search))
  const signIn = matching.filter((provider) => provider.auth.supportsOAuth)
  const apiKey = matching.filter((provider) => provider.auth.supportsApiKey)
  const other = matching.filter(
    (provider) => !provider.auth.supportsOAuth && !provider.auth.supportsApiKey,
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-tertiary"
        />
        <TextInput
          inputSize="sm"
          type="search"
          value={search}
          placeholder={`Search ${providers.length} providers`}
          aria-label="Search providers"
          onChange={(event) => setSearch(event.target.value)}
          className="pl-8"
        />
      </div>
      {matching.length === 0 ? (
        <p className="text-xs text-text-tertiary">No provider matches “{search.trim()}”.</p>
      ) : null}
      {signIn.length > 0 ? (
        <ProviderGroup title="Sign in with a subscription">
          <SignInRows providers={signIn} />
        </ProviderGroup>
      ) : null}
      {apiKey.length > 0 ? (
        <ProviderGroup title="Use an API key">
          <ApiKeyRows providers={apiKey} />
        </ProviderGroup>
      ) : null}
      {other.length > 0 ? (
        <ProviderGroup title="Needs more than a key">
          <ul className={GROUP_LIST_CLASS}>
            {other.map((provider) => (
              <li
                key={provider.provider}
                className="flex min-h-11 items-center justify-between gap-3 border-b border-border px-3 py-1.5 text-xs last:border-b-0"
              >
                <span className="truncate font-medium text-text-primary">
                  {provider.displayName}
                </span>
                {settingsLink('Set up in Settings')}
              </li>
            ))}
          </ul>
        </ProviderGroup>
      ) : null}
    </div>
  )
}

/**
 * Page 1 of the first-run dialog: providers Pi finds on this computer, a few suggested sign-ins and
 * API keys, and **Show all** for every provider Pi reports. Each row uses the same flows as
 * Settings › Connections.
 */
export function FirstRunProviderPage({
  setup,
  settingsLink,
}: {
  readonly setup: FirstRunModel
  readonly settingsLink: SettingsLink
}) {
  const [showAll, setShowAll] = useState(false)
  if (setup.providersLoading) {
    return <p className="text-xs text-text-tertiary">Looking for providers…</p>
  }
  const ollamaListed = setup.providers.some((provider) => provider.provider === OLLAMA_PROVIDER)
  const subscriptions = subscriptionProviders(setup.providers)
  const keys = suggestedApiKeyProviders(setup.providers)

  return (
    <div className="flex flex-col gap-3">
      <ModelStatus setup={setup} settingsLink={settingsLink} />
      {ollamaListed ? null : <OllamaOffer />}
      {showAll ? (
        <AllProviders providers={setup.providers} settingsLink={settingsLink} />
      ) : (
        <>
          {subscriptions.length > 0 ? (
            <ProviderGroup title="Sign in with a subscription you already have">
              <SignInRows providers={subscriptions} />
            </ProviderGroup>
          ) : null}
          {keys.length > 0 ? (
            <ProviderGroup title="Or use an API key">
              <ApiKeyRows providers={keys} />
            </ProviderGroup>
          ) : null}
        </>
      )}
      <Button
        variant="link"
        size="none"
        className="self-start text-xs"
        leftIcon={showAll ? <ChevronLeft className="size-3.5" /> : undefined}
        rightIcon={showAll ? undefined : <ChevronRight className="size-3.5" />}
        onClick={() => setShowAll((all) => !all)}
      >
        {showAll ? 'Back to suggested providers' : `Show all ${setup.providers.length} providers`}
      </Button>
    </div>
  )
}
