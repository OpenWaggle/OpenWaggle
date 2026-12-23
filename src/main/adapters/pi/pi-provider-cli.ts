import { matchBy } from '@diegogbrisa/ts-match'
import type { AuthEvent, AuthPrompt } from '@earendil-works/pi-ai'
import type { ProviderAuthSource } from '@shared/types/llm'
import { createLogger } from '../../logger'
import { createOpenWaggleGlobalPiSettingsManager } from './openwaggle-pi-settings-storage'
import { createPiModelRuntime } from './pi-model-runtime'
import { piProviderCredentialState } from './pi-provider-api-key'

const logger = createLogger('pi-provider-cli')

export interface ProviderCliInfo {
  readonly id: string
  readonly name: string
  readonly supportsOAuth: boolean
  readonly supportsApiKey: boolean
  readonly configured: boolean
  readonly source: ProviderAuthSource
}

export interface ProviderCliOAuthHandlers {
  readonly onAuthUrl: (url: string, instructions?: string) => void
  readonly onDeviceCode: (code: {
    readonly userCode: string
    readonly verificationUri: string
    readonly expiresInSeconds?: number
  }) => void
  readonly onInfo: (message: string) => void
  readonly onSelect: (prompt: {
    readonly message: string
    readonly options: readonly { readonly id: string; readonly label: string }[]
  }) => Promise<string | undefined>
  readonly onPrompt: (
    prompt: {
      readonly message: string
      readonly placeholder?: string
      readonly secret?: boolean
      readonly allowEmpty?: boolean
    },
    signal?: AbortSignal,
  ) => Promise<string>
}

export interface ProviderCliRuntime {
  readonly listProviders: () => Promise<readonly ProviderCliInfo[]>
  readonly loginOAuth: (
    providerId: string,
    handlers: ProviderCliOAuthHandlers,
    signal?: AbortSignal,
  ) => Promise<void>
  readonly loginApiKey: (providerId: string, apiKey: string) => Promise<void>
  readonly logout: (providerId: string) => Promise<void>
}

function handleAuthEvent(event: AuthEvent, handlers: ProviderCliOAuthHandlers) {
  matchBy(event, 'type')
    .with('auth_url', (current) => handlers.onAuthUrl(current.url, current.instructions))
    .with('device_code', (current) =>
      handlers.onDeviceCode({
        userCode: current.userCode,
        verificationUri: current.verificationUri,
        ...(current.expiresInSeconds === undefined
          ? {}
          : { expiresInSeconds: current.expiresInSeconds }),
      }),
    )
    .with('info', 'progress', (current) => {
      if (current.message) handlers.onInfo(current.message)
    })
    .exhaustive()
}

function handleAuthPrompt(prompt: AuthPrompt, handlers: ProviderCliOAuthHandlers) {
  return matchBy(prompt, 'type')
    .with('select', async (current) => {
      const choice = await handlers.onSelect({
        message: current.message,
        options: current.options.map((option) => ({ id: option.id, label: option.label })),
      })
      if (choice === undefined) throw new Error('Sign-in cancelled.')
      return choice
    })
    .with('manual_code', (current) =>
      handlers.onPrompt(
        {
          message: current.message,
          ...(current.placeholder === undefined ? {} : { placeholder: current.placeholder }),
        },
        current.signal,
      ),
    )
    .with('text', 'secret', (current) =>
      handlers.onPrompt(
        {
          message: current.message,
          ...(current.placeholder === undefined ? {} : { placeholder: current.placeholder }),
          secret: current.type === 'secret',
          ...(current.type === 'text' ? { allowEmpty: true } : {}),
        },
        current.signal,
      ),
    )
    .exhaustive()
}

/**
 * Pi provider auth adapter for the `openwaggle providers` CLI (ADR 0095). Uses Pi's `ModelRuntime`
 * directly so a server with no browser signs in the same way Pi's own CLI does and writes Pi's
 * `~/.pi/agent/auth.json` and `settings.json`.
 */
export function createPiProviderCliRuntime() {
  const runtime: ProviderCliRuntime = {
    async listProviders() {
      const modelRuntime = await createPiModelRuntime()
      const credentials = new Map(
        (await modelRuntime.listCredentials()).map((entry) => [entry.providerId, entry.type]),
      )
      return modelRuntime
        .getProviders()
        .map((provider) => {
          const authStatus = modelRuntime.getProviderAuthStatus(provider.id)
          const state = piProviderCredentialState(
            credentials.get(provider.id),
            authStatus.configured,
          )
          return {
            id: provider.id,
            name: provider.name || provider.id,
            supportsOAuth: provider.auth.oauth !== undefined,
            supportsApiKey: provider.auth.apiKey !== undefined,
            configured: state.configured,
            source: state.source,
          } satisfies ProviderCliInfo
        })
        .sort((left, right) => left.id.localeCompare(right.id))
    },

    async loginOAuth(providerId, handlers, signal) {
      const modelRuntime = await createPiModelRuntime()
      if (!modelRuntime.getProvider(providerId)?.auth.oauth) {
        throw new Error(`Provider '${providerId}' does not support OAuth sign-in.`)
      }
      const settingsManager = createOpenWaggleGlobalPiSettingsManager()
      try {
        await modelRuntime.login(
          providerId,
          'oauth',
          {
            ...(signal ? { signal } : {}),
            notify: (event) => handleAuthEvent(event, handlers),
            prompt: (prompt) => handleAuthPrompt(prompt, handlers),
          },
          { getDeviceId: () => settingsManager.getOrCreateDeviceId() },
        )
        await modelRuntime.settleCredentialWrites()
      } finally {
        await settingsManager.flush()
        for (const failure of settingsManager.drainErrors()) {
          logger.warn('Failed to save Pi settings after CLI sign-in', {
            provider: providerId,
            scope: failure.scope,
            path: failure.path,
            error: failure.error.message,
          })
        }
      }
    },

    async loginApiKey(providerId, apiKey) {
      const modelRuntime = await createPiModelRuntime()
      const provider = modelRuntime.getProvider(providerId)
      if (!provider) throw new Error(`Unknown provider '${providerId}'.`)
      if (!provider.auth.apiKey) {
        throw new Error(`Provider '${providerId}' does not accept an API key.`)
      }
      await modelRuntime.login(providerId, 'api_key', {
        notify() {},
        prompt: async () => apiKey,
      })
      await modelRuntime.settleCredentialWrites()
    },

    async logout(providerId) {
      const modelRuntime = await createPiModelRuntime()
      await modelRuntime.logout(providerId)
      await modelRuntime.settleCredentialWrites()
    },
  }
  return runtime
}
