import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type ProviderCredentialInUse,
  type SourceControlCli,
  type SourceControlHostCredentialState,
  type SourceControlHostEntry,
  type SourceControlHostsOverview,
  sourceControlCliForProvider,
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
import { approvedDeclarationHosts } from './provider-token-check'
import { providerChoices } from './source-control-remote-resolution'
import type { SourceControlSettingsAccess } from './source-control-settings-access'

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

/** The account a token signs in as on a host, or null when the host does not say. */
export type TokenAccount = (host: string, token: string) => Promise<string | null>

/** The account lookup of each provider whose tokens OpenWaggle asks about. */
export type TokenAccounts = Partial<Readonly<Record<SourceControlProviderId, TokenAccount>>>

/**
 * The credential state with the account a saved or environment token signs in as, from
 * `tokenAccount`: Settings passes the Host's shared login cache, which asks the host once per
 * token (the check on Save or a pull request read may have asked already).
 */
async function withTokenAccount(
  entry: SourceControlHostEntry,
  deps: HostCredentialOverviewDeps,
  tokenAccounts: TokenAccounts,
) {
  const { credential: state, provider } = entry
  const inUse = state?.inUse ?? null
  if (provider === null || state === null || inUse === null || inUse.source === 'cli') return entry
  // A provider with no lookup (GitLab: no driver calls its API yet) is not asked.
  const tokenAccount = tokenAccounts[provider]
  if (tokenAccount === undefined) return entry
  const token = await tokenInUse(provider, entry.host, inUse, deps)
  if (token === null) return entry
  const account = await tokenAccount(entry.host, token)
  const credential: SourceControlHostCredentialState = { ...state, inUse: { ...inUse, account } }
  const named: SourceControlHostEntry = { ...entry, credential }
  return named
}

/** The provider each CLI signs in to. */
const CLI_PROVIDERS = {
  gh: 'github',
  glab: 'gitlab',
  src: 'tanstack-source',
} as const satisfies Record<SourceControlCli, SourceControlProviderId>

/**
 * Every host OpenWaggle knows: CLI configs, the user's choices, providers it detected, and hosts
 * with a saved token, each with the Provider credential it would use now. With `tokenAccounts`,
 * a saved or environment token of a provider listed there carries its account (Settings only).
 */
export async function listSourceControlHosts(
  access: SourceControlSettingsAccess,
  deps: Partial<SourceControlConfigurationDeps> = {},
  credentialDeps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
  tokenAccounts?: TokenAccounts,
) {
  const resolvedDeps = { ...LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS, ...deps }
  const [settings, cliHosts, gh, glab, src, savedTokens] = await Promise.all([
    access.read(),
    resolvedDeps.readCliHosts(),
    resolvedDeps.isCliInstalled('gh'),
    resolvedDeps.isCliInstalled('glab'),
    resolvedDeps.isCliInstalled('src'),
    readSavedProviderTokens(credentialDeps),
  ])
  const environment = credentialDeps.environment()
  const cliInstalled = { gh, glab, src }
  const approvedDeclarations = approvedDeclarationHosts(settings.sourceControlProjectDeclarations)
  const hosts = new Set([
    ...cliHosts.github.map((entry) => entry.host),
    ...cliHosts.gitlab.map((entry) => entry.host),
    ...cliHosts['tanstack-source'].map((entry) => entry.host),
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
      ? (cliHosts[decision.provider].find((entry) => entry.host === host)?.accounts ?? [])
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
    tokenAccounts === undefined
      ? entries
      : await Promise.all(
          entries.map((entry) => withTokenAccount(entry, credentialDeps, tokenAccounts)),
        )
  const overview: SourceControlHostsOverview = { hosts: hostsWithAccounts, cliInstalled }
  return overview
}

/** How long the page trusts a CLI's installed check: installing gh, glab or src is rare. */
const CLI_CHECK_KEEP_MS = 60_000
const cliChecks = new Map<
  SourceControlCli,
  { readonly at: number; readonly installed: Promise<boolean> }
>()

/**
 * The live installed check, run at most once a minute per CLI. Only a yes is kept: a no may be
 * the `--version` timeout on a busy start, so the next call checks again.
 */
function rememberedCliInstalled(cli: SourceControlCli) {
  const kept = cliChecks.get(cli)
  if (kept !== undefined && Date.now() - kept.at < CLI_CHECK_KEEP_MS) return kept.installed
  // The check resolves a failed spawn as a no (child-process-run.ts), so it never rejects.
  const installed = LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS.isCliInstalled(cli).then((yes) => {
    if (!yes) cliChecks.delete(cli)
    return yes
  })
  cliChecks.set(cli, { at: Date.now(), installed })
  return installed
}

/**
 * A host with a credential in use, or, for a provider OpenWaggle resolves no credential for
 * (GitLab: glab keeps its own sign-in), one whose installed CLI is signed in to it.
 */
function isConnected(entry: SourceControlHostEntry) {
  if (entry.unsupported) return false
  if (entry.credential !== null) return entry.credential.inUse !== null
  return entry.cliInstalled && entry.accounts.length > 0
}

/**
 * The hosts the Pull requests page reads (ADR 0108): each with a decided provider and a
 * credential in use now, and github.com when only an environment token names it. None when
 * nothing is connected, so a person with no account makes no host call; one who signs in later
 * is read at the next call. A CLI is checked only when its config lists a host, and its answer
 * is kept a minute when it is a yes, so a CLI installed since is seen within that minute.
 */
export async function connectedChangeRequestHosts(
  access: SourceControlSettingsAccess,
  deps: Partial<SourceControlConfigurationDeps> = {},
  credentialDeps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
) {
  const cliHosts = (deps.readCliHosts ?? LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS.readCliHosts)()
  const isInstalled = deps.isCliInstalled ?? rememberedCliInstalled
  const listedDeps: SourceControlConfigurationDeps = {
    readCliHosts: () => cliHosts,
    isCliInstalled: async (cli) =>
      (await cliHosts)[CLI_PROVIDERS[cli]].length > 0 && isInstalled(cli),
  }
  const overview = await listSourceControlHosts(access, listedDeps, credentialDeps)
  const hosts = overview.hosts.flatMap((entry) =>
    entry.provider === null || !isConnected(entry)
      ? []
      : [{ provider: entry.provider, host: entry.host }],
  )
  const github = 'github.com'
  if (
    !hosts.some((entry) => entry.host === github) &&
    providerEnvironmentToken('github', github, credentialDeps.environment()) !== null
  ) {
    hosts.unshift({ provider: 'github', host: github })
  }
  return hosts
}
