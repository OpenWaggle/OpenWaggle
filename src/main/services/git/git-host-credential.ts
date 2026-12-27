/*
 * A token Git presents to one HTTPS host for one command, so a fetch signs in as the Provider
 * account the change-request service uses (ADR 0098). The token reaches Git through the child's
 * environment only: a credential helper set at command scope (`GIT_CONFIG_COUNT`) prints it from
 * a variable, so it is never in a URL, an argument or a config file. The helper list for that
 * host is emptied first, so a helper the person configured (the `src` CLI's, a keychain) is not
 * asked for another account. As with a pinned push (`push-service.ts`), these settings take the
 * place of any `GIT_CONFIG_COUNT` settings the Host inherited, for this command only.
 */

/** A token for one host, as the Provider credential resolver hands it over. */
export interface GitHostCredential {
  /** `host` or `host:port`, lower case. */
  readonly host: string
  readonly token: string
}

/** How Git signs in for a fetch. */
export interface GitSignIn {
  /** The token Git presents to the host; null leaves Git's own sign-in. */
  readonly credential: GitHostCredential | null
  /** What a failed fetch tells the person to do, or null for the general advice. */
  readonly advice: string | null
  /** Why a push must not run at all: Git would push as another account (ADR 0048). */
  readonly refusal?: string
}

const TOKEN_VARIABLE = 'OPENWAGGLE_GIT_HOST_TOKEN'

/**
 * Git runs a `!` helper through the shell with the action as its argument; only `get` answers.
 * `printf` prints the token as it is, where some shells' `echo` reads backslashes.
 */
const HELPER = `!f() { test "$1" = get || return 0; echo username=x-access-token; printf 'password=%s\\n' "$${TOKEN_VARIABLE}"; }; f`

/** One `GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>` pair of a command-scope config. */
export interface GitCommandConfigEntry {
  readonly key: string
  readonly value: string
}

/**
 * The command-scope config that signs one Git command in to `credential.host`, and the variable
 * its helper reads, for a command that sets other command-scope config too (a pinned push).
 */
export function gitHostCredentialConfig(credential: GitHostCredential | null) {
  if (credential === null) return { entries: [], environment: {} }
  const key = `credential.https://${credential.host}.helper`
  const entries: readonly GitCommandConfigEntry[] = [
    { key, value: '' },
    { key, value: HELPER },
  ]
  const environment: Record<string, string> = { [TOKEN_VARIABLE]: credential.token }
  return { entries, environment }
}

/** The variables that set `entries` for one Git command (`GIT_CONFIG_COUNT`). */
export function commandScopeConfigEnvironment(entries: readonly GitCommandConfigEntry[]) {
  const environment: Record<string, string> = { GIT_CONFIG_COUNT: String(entries.length) }
  for (const [index, entry] of entries.entries()) {
    environment[`GIT_CONFIG_KEY_${index}`] = entry.key
    environment[`GIT_CONFIG_VALUE_${index}`] = entry.value
  }
  return environment
}

/** The variables that make one Git command sign in to `credential.host` with its token. */
export function gitHostCredentialEnvironment(credential: GitHostCredential | null) {
  if (credential === null) return {}
  const config = gitHostCredentialConfig(credential)
  return { ...commandScopeConfigEnvironment(config.entries), ...config.environment }
}
