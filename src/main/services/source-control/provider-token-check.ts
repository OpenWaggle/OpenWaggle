import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import { publicSourceControlProvider, sourceControlHostKey } from '@shared/types/source-control'
import {
  LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS,
  type SourceControlConfigurationDeps,
} from './source-control-configuration'
import { type ProviderTokenLogin, rememberTokenLogin } from './provider-token-login'
import type {
  SourceControlSettings,
  SourceControlSettingsAccess,
} from './source-control-settings-access'

/** The check of each provider whose tokens OpenWaggle asks about; GitLab takes no token. */
export type ProviderTokenLogins = Partial<
  Readonly<Record<SourceControlProviderId, ProviderTokenLogin>>
>

/**
 * A `checkToken` for saving a GitHub or TanStack Source token: only to a host Settings lists as
 * that provider ({@link isDecidedProviderHost}), since the check sends the token there (ADR 0048).
 * The host is asked who the token signs in as, and a refused token is not saved. The answer names
 * the account in Settings without asking again. GitLab has no check because it takes no token:
 * its one credential is the glab sign-in (ADR 0109), and the save refuses it before this runs.
 */
export function checkedTokenRefusal(
  tokenLogins: ProviderTokenLogins,
  isDecidedHost: (provider: SourceControlProviderId, host: string) => Promise<boolean>,
) {
  return async (provider: SourceControlProviderId, host: string, token: string) => {
    const tokenLogin = tokenLogins[provider]
    if (tokenLogin === undefined) return null
    if (!(await isDecidedHost(provider, host).catch(() => false))) {
      const name = SOURCE_CONTROL_PROVIDER_NAMES[provider]
      return `Not saved: OpenWaggle sends a token only to a host it lists as ${name}. Add ${host} as a ${name} host first.`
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

/** Hosts any project's approved declaration names; the Settings list shows them all. */
export function approvedDeclarationHosts(
  records: SourceControlSettings['sourceControlProjectDeclarations'],
) {
  const hosts: Record<string, SourceControlProviderId> = {}
  for (const record of Object.values(records)) {
    Object.assign(hosts, record.approved)
  }
  return hosts
}

/**
 * Whether Settings lists `host` as `provider`, by any of the ways it decides a provider: its name,
 * the person's choice, a project declaration they approved, what OpenWaggle detected from the
 * remote, or the provider CLI's sign-in. The row that offers **Add token** shows that decision,
 * and saving a token for the row is the person's own act, so a detected host counts too. A host
 * Settings does not list, or lists as something else, gets no token.
 */
export async function isDecidedProviderHost(
  access: SourceControlSettingsAccess,
  provider: SourceControlProviderId,
  host: string,
  readCliHosts: SourceControlConfigurationDeps['readCliHosts'] = LIVE_SOURCE_CONTROL_CONFIGURATION_DEPS.readCliHosts,
) {
  if (publicSourceControlProvider(host) === provider) return true
  const key = sourceControlHostKey(host)
  const settings = await access.read()
  const choice = settings.sourceControlHostProviders[key]
  if (choice !== undefined) return choice === provider
  if (approvedDeclarationHosts(settings.sourceControlProjectDeclarations)[key] === provider) {
    return true
  }
  if (settings.sourceControlDetectedHostProviders[key] === provider) return true
  const cliHosts = await readCliHosts()
  return cliHosts[provider].some((entry) => entry.host === key)
}
