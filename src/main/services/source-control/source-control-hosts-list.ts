import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type ProviderCredentialInUse,
  type SourceControlCli,
  type SourceControlHostCredentialState,
  type SourceControlHostEntry,
  type SourceControlHostsOverview,
  publicSourceControlProvider,
  sourceControlCliForProvider,
  sourceControlHostKey,
} from '@shared/types/source-control'
import type { GithubCliHost, SourceControlCliHosts } from './cli-host-config'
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
import { type ProviderTokenLogin, rememberTokenLogin } from './provider-token-login'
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

/**
 * The credential state with the account a saved or environment token signs in as, from
 * `tokenAccount`: Settings passes the Host's shared login cache, which asks the host once per
 * token (the check on Save or a pull request read may have asked already).
 */
async function withTokenAccount(
  entry: SourceControlHostEntry,
  deps: HostCredentialOverviewDeps,
  tokenAccount: TokenAccount,
) {
  const state = entry.credential
  const inUse = state?.inUse ?? null
  // Only GitHub tokens are asked about: no GitLab driver calls its API yet.
  if (state === null || entry.provider !== 'github' || inUse === null || inUse.source === 'cli') {
    return entry
  }
  const token = await tokenInUse(entry.provider, entry.host, inUse, deps)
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

/** The hosts a provider's CLI holds a sign-in for; none yet for TanStack Source's `src`. */
function cliHostsOf(cliHosts: SourceControlCliHosts, provider: SourceControlProviderId) {
  const none: readonly GithubCliHost[] = []
  return provider === 'tanstack-source' ? none : cliHosts[provider]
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
 * with a saved token, each with the Provider credential it would use now. With `tokenAccount`,
 * a saved or environment GitHub token carries its account (Settings only).
 */
export async function listSourceControlHosts(
  access: SourceControlSettingsAccess,
  deps: Partial<SourceControlConfigurationDeps> = {},
  credentialDeps: HostCredentialOverviewDeps = LIVE_HOST_CREDENTIAL_OVERVIEW_DEPS,
  tokenAccount?: TokenAccount,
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
      ? (cliHostsOf(cliHosts, decision.provider).find((entry) => entry.host === host)?.accounts ??
        [])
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
    tokenAccount === undefined
      ? entries
      : await Promise.all(
          entries.map((entry) => withTokenAccount(entry, credentialDeps, tokenAccount)),
        )
  const overview: SourceControlHostsOverview = { hosts: hostsWithAccounts, cliInstalled }
  return overview
}

/** How long the page trusts a CLI's installed check: installing gh or glab is rare. */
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
      cliHostsOf(await cliHosts, CLI_PROVIDERS[cli]).length > 0 && isInstalled(cli),
  }
  const overview = await listSourceControlHosts(access, listedDeps, credentialDeps)
  const hosts = overview.hosts.flatMap((entry) =>
    entry.provider === null || entry.unsupported || (entry.credential?.inUse ?? null) === null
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
