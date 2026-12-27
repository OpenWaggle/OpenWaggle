import type { SourceControlProviderId } from '@shared/types/change-request'
import { SOURCE_CONTROL_TOKEN_VARIABLES, sourceControlHostKey } from '@shared/types/source-control'
import type * as Redacted from 'effect/Redacted'
import type { ProviderCredential } from './provider-credential'
import { usesGithubDotComToken } from './source-control-environment'

/** An environment's variables by name, as the Session Host or a Run's shell has them. */
export type ProviderCredentialEnvironment = Readonly<Record<string, string | undefined>>

/** A variable a Run's shell gets so the provider's CLI there acts as the same account. */
export interface ProviderShellVariable {
  readonly name: string
  readonly value: Redacted.Redacted
}

interface ProviderEnvironmentRules {
  /** The token variables that apply to `host`, in the order the provider's CLI reads them. */
  readonly tokenVariables: (host: string, environment: ProviderCredentialEnvironment) => string[]
  /** Every variable a Run's shell may already hold the provider's token in. */
  readonly shellTokenVariables: readonly string[]
  /** What the environment lacked for `host`, for a failure's text. */
  readonly lack: (host: string, environment: ProviderCredentialEnvironment) => string
  /**
   * The variable a Run's shell gets for `host`, or null when none is safe to set in a shell with
   * `shellEnvironment`.
   */
  readonly shellVariable: (
    host: string,
    shellEnvironment: ProviderCredentialEnvironment,
  ) => string | null
}

const GITHUB_DOT_COM_VARIABLES = ['GH_TOKEN', 'GITHUB_TOKEN']
const GITHUB_ENTERPRISE_VARIABLES = ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']
const TANSTACK_SOURCE_VARIABLES = ['SRC_TOKEN']
const TANSTACK_SOURCE_PUBLIC_HOST = 'source.tanstack.com'

/** The host src sends SRC_TOKEN to: SRC_HOST, or source.tanstack.com without it. */
function tanstackSourceDefaultHost(environment: ProviderCredentialEnvironment) {
  const named = setValue(environment, 'SRC_HOST')
  return named === null ? TANSTACK_SOURCE_PUBLIC_HOST : sourceControlHostKey(named)
}

/**
 * Environment rules per provider (ADR 0098); a provider without rules takes no environment token.
 * gh reads `GH_TOKEN` for github.com and GitHub Enterprise Cloud (`*.ghe.com`), and the enterprise
 * variables for the one Enterprise Server host `GH_HOST` names. Any other host gets no enterprise
 * token, so a remote that names an unknown host is never handed it.
 */
const ENVIRONMENT_RULES: Readonly<
  Record<SourceControlProviderId, ProviderEnvironmentRules | null>
> = {
  github: {
    tokenVariables: (host, environment) => {
      if (usesGithubDotComToken(host)) return GITHUB_DOT_COM_VARIABLES
      const named = environment.GH_HOST
      return named !== undefined && sourceControlHostKey(named) === host
        ? GITHUB_ENTERPRISE_VARIABLES
        : []
    },
    lack: (host, environment) => {
      if (usesGithubDotComToken(host)) return 'GH_TOKEN and GITHUB_TOKEN are not set'
      const named = environment.GH_HOST
      return named !== undefined && sourceControlHostKey(named) === host
        ? 'GH_ENTERPRISE_TOKEN and GITHUB_ENTERPRISE_TOKEN are not set'
        : `GH_ENTERPRISE_TOKEN is not set with GH_HOST=${host}`
    },
    shellTokenVariables: GITHUB_DOT_COM_VARIABLES,
    // An Enterprise Server token needs GH_HOST too, which would move every gh command in the
    // shell to that host, so only github.com and *.ghe.com tokens are handed to a shell.
    shellVariable: (host, shellEnvironment) => {
      if (!usesGithubDotComToken(host)) return null
      // gh sends GH_TOKEN to whichever github.com or *.ghe.com host a command targets (go-gh
      // `pkg/auth/auth.go` `tokenForHost`), and GH_HOST names the host a command targets when
      // it gives none (`gh help environment`). With GH_HOST naming another host, the token would
      // go to that host, so the shell gets none.
      const named = setValue(shellEnvironment, 'GH_HOST')
      return named === null || sourceControlHostKey(named) === host ? 'GH_TOKEN' : null
    },
  },
  gitlab: null,
  // src sends SRC_TOKEN only to its default host: SRC_HOST, or source.tanstack.com without it.
  'tanstack-source': {
    tokenVariables: (host, environment) =>
      host === tanstackSourceDefaultHost(environment) ? TANSTACK_SOURCE_VARIABLES : [],
    lack: (host, environment) => {
      const defaultHost = tanstackSourceDefaultHost(environment)
      return host === defaultHost
        ? 'SRC_TOKEN is not set'
        : `SRC_TOKEN is sent only to ${defaultHost}`
    },
    shellTokenVariables: TANSTACK_SOURCE_VARIABLES,
    // ADR 0098 hands a Run's shell GH_TOKEN for github.com only: no TanStack Source token.
    shellVariable: () => null,
  },
}

/** The variables the environment source reads from the Session Host's environment. */
export const PROVIDER_CREDENTIAL_ENVIRONMENT_VARIABLES = [
  ...SOURCE_CONTROL_TOKEN_VARIABLES.github,
  ...SOURCE_CONTROL_TOKEN_VARIABLES.gitlab,
  ...SOURCE_CONTROL_TOKEN_VARIABLES['tanstack-source'],
  'GH_HOST',
  'SRC_HOST',
] as const

function setValue(environment: ProviderCredentialEnvironment, name: string) {
  const value = environment[name]?.trim()
  return value ? value : null
}

/** The first token variable that applies to `host` and is set, with its value. */
export function providerEnvironmentToken(
  provider: SourceControlProviderId,
  host: string,
  environment: ProviderCredentialEnvironment,
) {
  const rules = ENVIRONMENT_RULES[provider]
  if (!rules) return null
  for (const variable of rules.tokenVariables(sourceControlHostKey(host), environment)) {
    const token = setValue(environment, variable)
    if (token !== null) return { variable, token }
  }
  return null
}

/** What the environment lacked for `host`, such as "GH_TOKEN and GITHUB_TOKEN are not set". */
export function providerEnvironmentLack(
  provider: SourceControlProviderId,
  host: string,
  environment: ProviderCredentialEnvironment,
) {
  return (
    ENVIRONMENT_RULES[provider]?.lack(sourceControlHostKey(host), environment) ??
    'no environment token applies to it'
  )
}

/** Token variables that are set but do not apply to `host`, such as an unpaired enterprise token. */
export function inapplicableProviderTokenVariables(
  provider: SourceControlProviderId,
  host: string,
  environment: ProviderCredentialEnvironment,
) {
  const applicable = new Set(
    ENVIRONMENT_RULES[provider]?.tokenVariables(sourceControlHostKey(host), environment),
  )
  return SOURCE_CONTROL_TOKEN_VARIABLES[provider].filter(
    (name) => setValue(environment, name) !== null && !applicable.has(name),
  )
}

/**
 * The token variable a Run's shell may get for a repository on `host`, or null when it gets none:
 * when the shell already holds one of the provider's token variables, which the person set
 * themselves, or when the host's token cannot be handed over without moving the CLI's host.
 * Known before any credential is resolved.
 */
export function providerShellVariableName(
  provider: SourceControlProviderId,
  host: string,
  shellEnvironment: ProviderCredentialEnvironment,
) {
  const rules = ENVIRONMENT_RULES[provider]
  if (!rules) return null
  if (rules.shellTokenVariables.some((variable) => setValue(shellEnvironment, variable) !== null)) {
    return null
  }
  return rules.shellVariable(sourceControlHostKey(host), shellEnvironment)
}

/**
 * The variables a Run's shell should get so the provider's CLI there acts as the account of
 * `credential` (ADR 0098: the agent acts as the same account), as
 * {@link providerShellVariableName} decides.
 */
export function providerCredentialShellEnvironment(
  credential: ProviderCredential,
  shellEnvironment: ProviderCredentialEnvironment,
) {
  const variables: ProviderShellVariable[] = []
  const name = providerShellVariableName(credential.provider, credential.host, shellEnvironment)
  if (name !== null) variables.push({ name, value: credential.token })
  return variables
}
