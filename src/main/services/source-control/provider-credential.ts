import type { SourceControlFailure, SourceControlProviderId } from '@shared/types/change-request'
import {
  isSourceControlHostName,
  type ProviderCredentialSource,
  type SourceControlCli,
  sourceControlHostKey,
} from '@shared/types/source-control'
import * as Redacted from 'effect/Redacted'
import type { CliResult } from '../../adapters/source-control/cli-runner'
import { createLogger } from '../../logger'
import type { ProviderTokenStore } from '../../ports/provider-token-store'
import type { SourceControlCliHosts } from './cli-host-config'
import { createCliTokenCache, providerCliRules } from './provider-credential-cli'
import { credentialFromCli } from './provider-credential-cli-lookup'
import {
  type ProviderCredentialEnvironment,
  providerEnvironmentToken,
} from './provider-credential-environment'
import { failure, success } from './provider-credential-result'
import {
  invalidHostMessage,
  lookupFailedMessage,
  unreadableSavedTokenMessage,
  unresolvedProviderMessage,
} from './provider-credential-text'

export type { ProviderCredentialSource } from '@shared/types/source-control'
export { providerCredentialCli, resolvesProviderCredentials } from './provider-credential-cli'

const logger = createLogger('source-control-credentials')

/**
 * The secret OpenWaggle presents to a Source control host to act as one Provider account (ADR
 * 0098). Main process only: the token is redacted, so a log line, an error or a Session Output that
 * prints the credential shows `<redacted>`; only `Redacted.value` reads it.
 */
export interface ProviderCredential {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly token: Redacted.Redacted
  readonly source: ProviderCredentialSource
  /** The Provider account the token belongs to, when the source names it. */
  readonly account: string | null
  /** The variable an environment token came from, such as `GH_TOKEN`. */
  readonly environmentVariable: string | null
  /**
   * The account remembered for the repository when a read used another one because the CLI gave
   * no token for it; null otherwise. A saved or environment token is host-wide, never a fallback.
   */
  readonly fellBackFrom: string | null
}

/** No credential, in the `SourceControlFailure` shape, naming the source and account it tried. */
export type ProviderCredentialFailure = SourceControlFailure & {
  readonly source: ProviderCredentialSource | null
  readonly account: string | null
}

export type ProviderCredentialResult =
  | { readonly ok: true; readonly credential: ProviderCredential }
  | ProviderCredentialFailure

export interface ProviderCredentialRequest {
  readonly provider: SourceControlProviderId
  readonly host: string
  /**
   * What the credential is for. A `write` (create, merge, checkout, comment) is sent only as the
   * account remembered for the repository when there is one, never as another (ADR 0048); a `read`
   * falls back to the CLI's active account and says so in `fellBackFrom`.
   */
  readonly operation: 'read' | 'write'
  /** `owner/name`: the Provider account remembered for it is asked for before the active one. */
  readonly repository?: string
  /**
   * For a read only: ask the CLI for this account's token and no other, to try a read again as
   * another account the CLI holds when the first could not see the repository (ADR 0048). A saved
   * or environment token still comes first, since it is host-wide.
   */
  readonly account?: string
  /** Where the provider CLI runs; the user's home directory otherwise. */
  readonly projectPath?: string
}

/** Everything the resolver reads outside the process. */
export interface ProviderCredentialDeps {
  readonly tokens: () => Promise<ProviderTokenStore>
  readonly environment: () => ProviderCredentialEnvironment
  readonly cliHosts: () => Promise<SourceControlCliHosts>
  /** Runs the provider CLI without the Host's token variables and without prompts. */
  readonly runCli: (
    command: SourceControlCli,
    args: readonly string[],
    cwd: string,
  ) => Promise<CliResult>
  /** The Provider account remembered for a repository key (`host/owner/name`). */
  readonly rememberedAccount: (repositoryKey: string) => Promise<string | null>
  readonly defaultCwd: () => string
  readonly now: () => number
}

function unexpectedFailure(provider: SourceControlProviderId) {
  return (error: unknown) => {
    logger.warn('Could not look up a source-control credential', {
      provider,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return failure('unknown', lookupFailedMessage(provider), { source: null, account: null })
  }
}

/** The token saved in Settings, null when none; `ok: false` when one is saved but does not open. */
async function savedToken(
  deps: ProviderCredentialDeps,
  provider: SourceControlProviderId,
  host: string,
) {
  try {
    return { ok: true as const, token: await (await deps.tokens()).read(provider, host) }
  } catch (error) {
    logger.warn('Could not open a saved source-control token', {
      provider,
      host,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return { ok: false as const }
  }
}

/**
 * The Provider credential resolver of ADR 0098. For a host it tries, in order, a token saved in
 * Settings, a token in the Session Host's environment, then the provider CLI's sign-in for the
 * account remembered for the repository and then, for a read only, its active account. The CLI is
 * never told to switch accounts, and a token it hands over is kept briefly.
 */
export function createProviderCredentialResolver(deps: ProviderCredentialDeps) {
  const cache = createCliTokenCache(deps.now)

  async function resolve(request: ProviderCredentialRequest) {
    const { provider } = request
    const host = sourceControlHostKey(request.host)
    if (!isSourceControlHostName(host)) {
      return failure('invalid-target', invalidHostMessage(), { source: null, account: null })
    }
    const rules = providerCliRules(provider)
    if (!rules) {
      return failure('unknown', unresolvedProviderMessage(provider, host), {
        source: null,
        account: null,
      })
    }
    const saved = await savedToken(deps, provider, host)
    if (!saved.ok) {
      return failure('not-authenticated', unreadableSavedTokenMessage(provider, host), {
        source: 'settings',
        account: null,
      })
    }
    if (saved.token !== null) {
      return success(
        {
          provider,
          host,
          source: 'settings',
          account: null,
          environmentVariable: null,
          fellBackFrom: null,
        },
        saved.token,
      )
    }
    const environment = deps.environment()
    const fromEnvironment = providerEnvironmentToken(provider, host, environment)
    if (fromEnvironment) {
      return success(
        {
          provider,
          host,
          source: 'environment',
          account: null,
          environmentVariable: fromEnvironment.variable,
          fellBackFrom: null,
        },
        fromEnvironment.token,
      )
    }
    return credentialFromCli(deps, cache, { request, host, rules, environment })
  }

  return {
    /** Never rejects: a source that throws unexpectedly becomes a failure that names the host. */
    resolve: (request: ProviderCredentialRequest) =>
      resolve(request).catch(unexpectedFailure(request.provider)),
    /**
     * Forgets a CLI token the provider refused, so the next request asks the CLI again (the person
     * may have signed in again meanwhile). A saved or environment token is read on each request.
     */
    invalidate: (host: string, rejectedToken: string | Redacted.Redacted) =>
      cache.invalidate(
        sourceControlHostKey(host),
        Redacted.isRedacted(rejectedToken) ? Redacted.value(rejectedToken) : rejectedToken,
      ),
  }
}

export type ProviderCredentialResolver = ReturnType<typeof createProviderCredentialResolver>
