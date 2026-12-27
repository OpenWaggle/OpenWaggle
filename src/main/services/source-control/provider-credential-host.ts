import { isMatching, P } from '@openwaggle/ts-match'
import {
  SOURCE_CONTROL_PROVIDER_IDS,
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import {
  isSourceControlHostName,
  type ProviderCredentialInUse,
  type SourceControlConfigureResult,
  type SourceControlHostCredentialState,
  type SourceControlProviderAccount,
  sourceControlCliForProvider,
  sourceControlHostKey,
} from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import type * as Redacted from 'effect/Redacted'
import { homeDirectory } from '../../adapters/platform/platform-info'
import { runCli } from '../../adapters/source-control/cli-runner'
import { sourceControlCliInvocation } from '../../adapters/source-control/tanstack-source-cli'
import { getSourceControlCliEnv, readEnvironmentVariables } from '../../env'
import { createLogger } from '../../logger'
import type { ProviderTokenStore, SavedProviderToken } from '../../ports/provider-token-store'
import { lazyModule } from '../../utils/lazy-module'
import { readSourceControlCliHosts } from './cli-host-config'
import {
  createProviderCredentialResolver,
  type ProviderCredentialDeps,
  type ProviderCredentialRequest,
  type ProviderCredentialResolver,
  providerCredentialCli,
  resolvesProviderCredentials,
} from './provider-credential'
import {
  PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES,
  type ProviderCredentialEnvironment,
  providerEnvironmentToken,
} from './provider-credential-environment'
import { sourceControlSettingsAccess } from './source-control-runtime'

/*
 * The Session Host's Provider credentials (ADR 0098): the live resolver, and Settings > Connections
 * > Source control tokens, which the Host saves and removes since it is the process that reads
 * them. A token never comes back to a window.
 */

/** The token store brings the encrypted vault, so it loads on the first credential request. */
const loadTokenStore = lazyModule(
  () => import('../../adapters/source-control/provider-token-store'),
)

export async function liveProviderTokenStore() {
  return (await loadTokenStore()).providerTokenStore()
}

/**
 * The CLI's environment for handing over a token: no inherited token variables (they would be
 * handed back instead of the stored sign-in), no prompt, and no debug output that could print it.
 */
function tokenCliEnvironment() {
  const env = getSourceControlCliEnv()
  env.GH_PROMPT_DISABLED = '1'
  delete env.GH_DEBUG
  return env
}

export const LIVE_PROVIDER_CREDENTIAL_DEPS: ProviderCredentialDeps = {
  tokens: liveProviderTokenStore,
  environment: () => readEnvironmentVariables(PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES),
  cliHosts: () => readSourceControlCliHosts(),
  runCli: async (cli, args, cwd) => {
    const run = await sourceControlCliInvocation(cli, args)
    return runCli(run.command, run.args, cwd, { env: tokenCliEnvironment() })
  },
  rememberedAccount: async (repositoryKey) =>
    (await sourceControlSettingsAccess().read()).sourceControlRepositoryAccounts[repositoryKey] ??
    null,
  defaultCwd: homeDirectory,
  now: () => Date.now(),
}

let liveResolver: ProviderCredentialResolver | undefined

function resolver() {
  liveResolver ??= createProviderCredentialResolver(LIVE_PROVIDER_CREDENTIAL_DEPS)
  return liveResolver
}

/**
 * Which credential to use for a repository on a host (ADR 0098): a token saved in Settings, the
 * Session Host's environment token, then the provider CLI's sign-in for the account remembered for
 * the repository, then its active account. Never throws; a failure names the source and account.
 */
export function resolveProviderCredential(request: ProviderCredentialRequest) {
  return resolver().resolve(request)
}

/** Forgets a CLI token the provider refused, so the next request asks the CLI again. */
export function invalidateProviderCredential(
  host: string,
  rejectedToken: string | Redacted.Redacted,
) {
  resolver().invalidate(host, rejectedToken)
}

const logger = createLogger('source-control-tokens')

/** Longer than any GitHub token; a longer paste is not a token. */
const MAX_TOKEN_LENGTH = 4096
const WHITESPACE = /\s/u

const providerPattern = P.union(...SOURCE_CONTROL_PROVIDER_IDS)
const savePattern = { provider: providerPattern, host: P.string, token: P.string }
const removePattern = { provider: providerPattern, host: P.string }

export interface HostCredentialOverviewDeps {
  readonly tokens: () => Promise<ProviderTokenStore>
  readonly environment: () => ProviderCredentialEnvironment
  /**
   * Asks the host about a token before it is saved: the sentence that refuses it, never repeating
   * it, or null when the host accepts it. Without it a token is saved unchecked.
   */
  readonly checkToken?: (
    provider: SourceControlProviderId,
    host: string,
    token: string,
  ) => Promise<string | null>
}

export const LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS: HostCredentialOverviewDeps = {
  tokens: liveProviderTokenStore,
  environment: () => readEnvironmentVariables(PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES),
}

function refused(message: string) {
  const effect: Effect.Effect<SourceControlConfigureResult> = Effect.succeed({ ok: false, message })
  return effect
}

/** The validated host and provider of a request, or the sentence that refuses it. */
function tokenTarget(provider: SourceControlProviderId, rawHost: string) {
  const host = sourceControlHostKey(rawHost)
  if (!isSourceControlHostName(host)) return { ok: false as const, message: 'Choose a host name.' }
  if (!resolvesProviderCredentials(provider)) {
    // GitLab: its one credential is the glab sign-in (ADR 0109), so no token is kept to remove.
    const [name, cli] = [
      SOURCE_CONTROL_PROVIDER_NAMES[provider],
      sourceControlCliForProvider(provider),
    ]
    const message = `OpenWaggle keeps no ${name} token: ${name} signs in through ${cli}. Run ${cli} auth login to sign in.`
    return { ok: false as const, message }
  }
  return { ok: true as const, host }
}

/**
 * Runs one store change to its end, even when the window that asked goes away. A failure is said
 * in the person's words and never carries the token or the store's own text.
 */
function storeChange(
  action: 'save' | 'remove',
  host: string,
  change: (store: ProviderTokenStore) => Promise<void>,
  deps: HostCredentialOverviewDeps,
) {
  const effect: Effect.Effect<SourceControlConfigureResult> = Effect.promise(async () => {
    try {
      await change(await deps.tokens())
      return { ok: true } satisfies SourceControlConfigureResult
    } catch (cause) {
      logger.warn(`Could not ${action} a source-control token`, {
        host,
        error: cause instanceof Error ? cause.name : 'unknown',
      })
      const result: SourceControlConfigureResult = {
        ok: false,
        message: `OpenWaggle could not ${action} the token for ${host}.`,
      }
      return result
    }
  }).pipe(Effect.uninterruptible)
  return effect
}

/**
 * Saves or replaces the token of one host once the host accepts it; its value is never echoed in
 * a refusal.
 */
export function saveSourceControlHostTokenOperation(
  input: unknown,
  deps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
) {
  if (!isMatching(savePattern, input)) return refused('A token needs a provider and a host.')
  const target = tokenTarget(input.provider, input.host)
  if (!target.ok) return refused(target.message)
  const token = input.token.trim()
  if (token.length === 0) return refused('Paste a token to save.')
  if (token.length > MAX_TOKEN_LENGTH || WHITESPACE.test(token)) {
    return refused('That does not look like a token: a token is one word with no spaces.')
  }
  const { checkToken } = deps
  const check = checkToken
    ? Effect.promise(() => checkToken(input.provider, target.host, token))
    : Effect.succeed<string | null>(null)
  return check.pipe(
    Effect.flatMap((refusal) =>
      refusal === null
        ? storeChange(
            'save',
            target.host,
            (store) => store.save(input.provider, target.host, token),
            deps,
          )
        : refused(refusal),
    ),
  )
}

export function removeSourceControlHostTokenOperation(
  input: unknown,
  deps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
) {
  if (!isMatching(removePattern, input)) return refused('Name the host whose token to remove.')
  const target = tokenTarget(input.provider, input.host)
  if (!target.ok) return refused(target.message)
  return storeChange(
    'remove',
    target.host,
    (store) => store.remove(input.provider, target.host),
    deps,
  )
}

/** The saved tokens, listed without opening any; none when the store cannot be read (logged). */
export async function readSavedProviderTokens(deps: HostCredentialOverviewDeps) {
  try {
    return await (await deps.tokens()).list()
  } catch (error) {
    logger.warn('Could not list the saved source-control tokens', {
      error: error instanceof Error ? error.name : 'unknown',
    })
    const none: readonly SavedProviderToken[] = []
    return none
  }
}

/**
 * The credential a host would use now, for Settings, read without opening a secret or running the
 * CLI: a saved token, then an environment token, then the CLI's active account.
 */
export function providerCredentialInUse(input: {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly tokenSaved: boolean
  readonly environment: ProviderCredentialEnvironment
  readonly accounts: readonly SourceControlProviderAccount[]
  readonly cliInstalled: boolean
}) {
  const cli = providerCredentialCli(input.provider)
  const none: ProviderCredentialInUse | null = null
  if (cli === null) return none
  if (input.tokenSaved) {
    return { source: 'settings', account: null } satisfies ProviderCredentialInUse
  }
  const fromEnvironment = providerEnvironmentToken(input.provider, input.host, input.environment)
  if (fromEnvironment) {
    return {
      source: 'environment',
      variable: fromEnvironment.variable,
      account: null,
    } satisfies ProviderCredentialInUse
  }
  const active = input.accounts.find((account) => account.active) ?? input.accounts[0]
  if (!input.cliInstalled || !active) return none
  return { source: 'cli', cli, account: active.login } satisfies ProviderCredentialInUse
}

/** A host row's credential for Settings; null for a provider OpenWaggle resolves none for yet. */
export function hostCredentialState(input: {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly savedTokens: readonly SavedProviderToken[]
  readonly environment: ProviderCredentialEnvironment
  readonly accounts: readonly SourceControlProviderAccount[]
  readonly cliInstalled: boolean
}) {
  if (!resolvesProviderCredentials(input.provider)) return null
  const saved = input.savedTokens.find(
    (token) => token.provider === input.provider && token.host === input.host,
  )
  const state: SourceControlHostCredentialState = {
    savedTokenAt: saved?.savedAt ?? null,
    inUse: providerCredentialInUse({ ...input, tokenSaved: saved !== undefined }),
  }
  return state
}
