import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type ProviderCredentialInUse,
  type SourceControlHostCredentialState,
  type SourceControlHostEntry,
  type SourceControlHostsOverview,
  publicSourceControlProvider,
  sourceControlCliForProvider,
  sourceControlHostKey,
} from '@shared/types/source-control'
import { decideSourceControlHostProvider } from './host-provider-decision'
import {
  type HostCredentialOverviewDeps,
  hostCredentialState,
  LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
  readSavedProviderTokens,
} from './provider-credential-host'
import { providerEnvironmentToken } from './provider-credential-environment'
import {
  LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS,
  type SourceControlConfigurationDeps,
} from './source-control-configuration'
import {
  knownTokenLogin,
  type ProviderTokenLogin,
  rememberTokenLogin,
  tokenLoginFor,
} from './provider-token-login'
import { providerChoices } from './source-control-remote-resolution'
import type {
  SourceControlSettings,
  SourceControlSettingsAccess,
} from './source-control-settings-access'

/**
 * A `checkToken` for saving a GitHub token: only to a host Settings lists as GitHub
 * ({@link isDecidedGithubHost}), since the check sends the token there (ADR 0048). The host is
 * asked who the token signs in as, and a refused token is not saved. The answer names the account
 * in Settings without asking again. A GitLab token is saved unchecked:
 * no GitLab driver calls its API yet.
 */
export function checkedTokenRefusal(
  tokenLogin: ProviderTokenLogin,
  isGithubHost: (host: string) => Promise<boolean>,
) {
  return async (provider: SourceControlProviderId, host: string, token: string) => {
    if (provider !== 'github') return null
    if (!(await isGithubHost(host).catch(() => false))) {
      return `Not saved: OpenWaggle sends a token only to a host it lists as GitHub. Add ${host} as a GitHub host first.`
    }
    const answer = await tokenLogin(host, token).catch(() => null)
    if (answer === null) {
      return `Not saved: OpenWaggle could not check the token with ${host}.`
    }
    if (!answer.ok) return `Not saved: ${answer.message}`
    rememberTokenLogin(host, token, answer.login)
    return null
  }
}

/**
 * Whether Settings lists `host` as GitHub, by any of the ways it decides a provider: its name, the
 * person's choice, a project declaration they approved, a gh sign-in, or what OpenWaggle detected
 * from the remote. The row that offers **Add token** shows that decision, and saving a token for
 * the row is the person's own act, so a detected host counts too. A host Settings does not list,
 * or lists as something else, gets no token.
 */
export async function isDecidedGithubHost(
  access: SourceControlSettingsAccess,
  host: string,
  readCliHosts: SourceControlConfigurationDeps['readCliHosts'] = LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS.readCliHosts,
) {
  if (publicSourceControlProvider(host) === 'github') return true
  const key = sourceControlHostKey(host)
  const settings = await access.read()
  const choice = settings.sourceControlHostProviders[key]
  if (choice !== undefined) return choice === 'github'
  if (approvedDeclarationHosts(settings.sourceControlProjectDeclarations)[key] === 'github') {
    return true
  }
  if (settings.sourceControlDetectedHostProviders[key] === 'github') return true
  const cliHosts = await readCliHosts()
  return cliHosts.github.some((entry) => entry.host === key)
}

/**
 * The account of a token for Settings, when known. An unknown token is asked about in the
 * background, so the hosts list never waits on it: the row names the account on a later read.
 */
function tokenAccount(host: string, token: string, tokenLogin: ProviderTokenLogin) {
  const known = knownTokenLogin(host, token)
  if (known !== undefined) return known
  void tokenLoginFor(host, token, tokenLogin)
  return null
}

/** The token a host's saved or environment credential holds, for naming its account. */
async function tokenInUse(
  provider: SourceControlProviderId,
  host: string,
  inUse: ProviderCredentialInUse,
  deps: HostCredentialOverviewDeps,
) {
  if (inUse.source === 'environment') {
    return providerEnvironmentToken(provider, host, deps.environment())?.token ?? null
  }
  if (inUse.source !== 'settings') return null
  try {
    return await (await deps.tokens()).read(provider, host)
  } catch {
    return null
  }
}

/**
 * The credential state with the account a saved or environment token signs in as, when known: one
 * request per token the Host has not heard named yet, so opening Settings again asks nothing new.
 */
async function withTokenAccount(
  entry: SourceControlHostEntry,
  deps: HostCredentialOverviewDeps,
  tokenLogin: ProviderTokenLogin,
) {
  const state = entry.credential
  const inUse = state?.inUse ?? null
  // Only GitHub tokens are asked about: no GitLab driver calls its API yet.
  if (state === null || entry.provider !== 'github' || inUse === null || inUse.source === 'cli') {
    return entry
  }
  const token = await tokenInUse(entry.provider, entry.host, inUse, deps)
  if (token === null) return entry
  const account = tokenAccount(entry.host, token, tokenLogin)
  const credential: SourceControlHostCredentialState = { ...state, inUse: { ...inUse, account } }
  const named: SourceControlHostEntry = { ...entry, credential }
  return named
}

/** Hosts any project's approved declaration names; the Settings list shows them all. */
function approvedDeclarationHosts(
  records: SourceControlSettings['sourceControlProjectDeclarations'],
) {
  const hosts: Record<string, SourceControlProviderId> = {}
  for (const record of Object.values(records)) {
    Object.assign(hosts, record.approved)
  }
  return hosts
}

/**
 * Every host OpenWaggle knows: CLI configs, the user's choices, providers it detected, and hosts
 * with a saved token, each with the Provider credential it would use now. With a `tokenLogin`, a
 * saved or environment token is named by the account the host answers for it (Settings only).
 */
export async function listSourceControlHosts(
  access: SourceControlSettingsAccess,
  deps: Partial<SourceControlConfigurationDeps> = {},
  credentialDeps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
  tokenLogin: ProviderTokenLogin | null = null,
) {
  const resolvedDeps = { ...LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS, ...deps }
  const [settings, cliHosts, gh, glab, savedTokens] = await Promise.all([
    access.read(),
    resolvedDeps.readCliHosts(),
    resolvedDeps.isCliInstalled('gh'),
    resolvedDeps.isCliInstalled('glab'),
    readSavedProviderTokens(credentialDeps),
  ])
  const environment = credentialDeps.environment()
  const cliInstalled = { gh, glab }
  const approvedDeclarations = approvedDeclarationHosts(settings.sourceControlProjectDeclarations)
  const hosts = new Set([
    ...cliHosts.github.map((entry) => entry.host),
    ...cliHosts.gitlab.map((entry) => entry.host),
    ...Object.keys(settings.sourceControlHostProviders),
    ...Object.keys(settings.sourceControlDetectedHostProviders),
    ...Object.keys(approvedDeclarations),
    ...savedTokens.map((token) => token.host),
  ])
  const userChoices = providerChoices(settings.sourceControlHostProviders)
  const entries = [...hosts].sort().map((host) => {
    if (settings.sourceControlHostProviders[host] === 'unsupported') {
      const result: SourceControlHostEntry = {
        host,
        provider: null,
        source: 'user-choice',
        unsupported: true,
        cli: null,
        cliInstalled: false,
        accounts: [],
        credential: null,
      }
      return result
    }
    const decision = decideSourceControlHostProvider(host, '', {
      userChoices,
      approvedDeclarations,
      cliHosts,
      credentialHelpers: {},
      detectedHosts: settings.sourceControlDetectedHostProviders,
    })
    const cli = decision ? sourceControlCliForProvider(decision.provider) : null
    const accounts = decision
      ? ((decision.provider === 'github' ? cliHosts.github : cliHosts.gitlab).find(
          (entry) => entry.host === host,
        )?.accounts ?? [])
      : []
    const installed = cli ? cliInstalled[cli] : false
    const result: SourceControlHostEntry = {
      host,
      provider: decision?.provider ?? null,
      source: decision?.source ?? null,
      unsupported: false,
      cli,
      cliInstalled: installed,
      accounts,
      credential: decision
        ? hostCredentialState({
            provider: decision.provider,
            host,
            savedTokens,
            environment,
            accounts,
            cliInstalled: installed,
          })
        : null,
    }
    return result
  })
  const hostsWithAccounts =
    tokenLogin === null
      ? entries
      : await Promise.all(
          entries.map((entry) => withTokenAccount(entry, credentialDeps, tokenLogin)),
        )
  const overview: SourceControlHostsOverview = { hosts: hostsWithAccounts, cliInstalled }
  return overview
}
