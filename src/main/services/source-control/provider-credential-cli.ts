import { TIME_UNIT } from '@shared/constants/time'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type { SourceControlCli, SourceControlProviderAccount } from '@shared/types/source-control'
import type { SourceControlCliHosts } from './cli-host-config'
import type { ProviderCredentialDeps } from './provider-credential'

/* The provider CLI, the last Provider credential source (ADR 0098). It is never told to switch. */

export interface ProviderCliRules {
  readonly cli: SourceControlCli
  readonly accounts: (
    hosts: SourceControlCliHosts,
    host: string,
  ) => readonly SourceControlProviderAccount[]
  /** The token of `login`, or of the CLI's active account when null. Never switches accounts. */
  readonly tokenArgs: (host: string, login: string | null) => readonly string[]
}

/** The CLI source per provider; a provider without one has no credential sources yet. */
const CLI_RULES: Readonly<Record<SourceControlProviderId, ProviderCliRules | null>> = {
  github: {
    cli: 'gh',
    accounts: (hosts, host) => hosts.github.find((entry) => entry.host === host)?.accounts ?? [],
    tokenArgs: (host, login) => [
      'auth',
      'token',
      '--hostname',
      host,
      ...(login === null ? [] : ['--user', login]),
    ],
  },
  gitlab: null,
  // `src auth token` takes gh's flags; `src auth switch` is never run (ADR 0109).
  'tanstack-source': {
    cli: 'src',
    accounts: (hosts, host) =>
      hosts['tanstack-source'].find((entry) => entry.host === host)?.accounts ?? [],
    tokenArgs: (host, login) => [
      'auth',
      'token',
      '--hostname',
      host,
      ...(login === null ? [] : ['--user', login]),
    ],
  },
}

/** The CLI that is the provider's last credential source; null when OpenWaggle resolves none. */
export function providerCredentialCli(provider: SourceControlProviderId) {
  return CLI_RULES[provider]?.cli ?? null
}

/** The provider's CLI source, or null when OpenWaggle resolves no credential for it. */
export function providerCliRules(provider: SourceControlProviderId) {
  return CLI_RULES[provider]
}

/** Whether OpenWaggle resolves credentials for the provider. */
export function resolvesProviderCredentials(provider: SourceControlProviderId) {
  return providerCredentialCli(provider) !== null
}

/**
 * The CLI's accounts to ask, in order. A read asks the account remembered for the repository, then
 * the active one. A write asks only the remembered account when there is one (ADR 0048: a write is
 * never sent as another account), and none when the CLI no longer holds it.
 */
export function accountsToAsk(
  accounts: readonly SourceControlProviderAccount[],
  remembered: string | null,
  operation: 'read' | 'write',
) {
  const rememberedAccount = accounts.find((account) => account.login === remembered)
  if (operation === 'write' && remembered !== null) {
    return rememberedAccount ? [rememberedAccount] : []
  }
  const logins = [rememberedAccount, accounts.find((account) => account.active)].flatMap(
    (account) => (account ? [account] : []),
  )
  return [...new Map(logins.map((account) => [account.login, account])).values()]
}

const SETTINGS_PAGE = 'Settings > Connections > Source control'

/**
 * A write refused because the account remembered for the repository gave no token: it names that
 * account and never the active one, which the write is not sent as.
 */
export function writeAccountMessage(
  cli: SourceControlCli,
  host: string,
  account: string,
  held: boolean,
) {
  const why = held
    ? `${cli} gave no token for the account ${account}`
    : `${cli} is no longer signed in to the account ${account}`
  return `OpenWaggle did not send this change to ${host}: ${why}, which is picked for this repository, and a change is never sent as another account. Run \`${cli} auth login --hostname ${host}\` as ${account}, or pick another account in ${SETTINGS_PAGE}.`
}

/** The CLI cannot hand over a named account's token because it predates `--user`. */
export function cliOutdatedMessage(cli: SourceControlCli, host: string, account: string) {
  return `The ${cli} CLI on this computer is too old to hand over the token of the account ${account} for ${host}. Update ${cli}, or save a token in ${SETTINGS_PAGE}.`
}

/** gh before 2.40 does not know `gh auth token --user`; cobra says so on stderr. */
const UNKNOWN_USER_FLAG = /unknown flag:? --user\b/iu

export async function askCli(
  deps: ProviderCredentialDeps,
  rules: ProviderCliRules,
  asked: { readonly host: string; readonly login: string | null; readonly cwd: string },
) {
  const result = await deps.runCli(rules.cli, rules.tokenArgs(asked.host, asked.login), asked.cwd)
  const token = result.stdout.trim()
  const outcome: CliTokenOutcome = result.missing
    ? { kind: 'cli-missing' }
    : result.code === 0 && token.length > 0
      ? { kind: 'token', token }
      : asked.login !== null && UNKNOWN_USER_FLAG.test(result.stderr)
        ? { kind: 'cli-outdated' }
        : { kind: 'not-signed-in' }
  return outcome
}

/** What a provider CLI answered when asked for one account's token. */
export type CliTokenOutcome =
  | { readonly kind: 'token'; readonly token: string }
  | { readonly kind: 'not-signed-in' }
  | { readonly kind: 'cli-missing' }
  /** The CLI is too old to hand over a named account's token (`--user`). */
  | { readonly kind: 'cli-outdated' }
  /** The CLI could not be run for another reason; never kept. */
  | { readonly kind: 'failed' }

const MISSING_LIFETIME_SECONDS = 10
/** How long a token the CLI handed over is used before the CLI is asked again (T3 Code's figure). */
export const CLI_TOKEN_LIFETIME_MS = TIME_UNIT.FIVE_MINUTES_MS
/** How long "no sign-in" or "no CLI" is believed, so a burst of reads asks once. */
export const CLI_MISSING_LIFETIME_MS = MISSING_LIFETIME_SECONDS * TIME_UNIT.MILLISECONDS_PER_SECOND
/** Most lookups kept; the oldest goes first. */
const MAX_ENTRIES = 64

interface CacheEntry {
  readonly host: string
  readonly outcome: Promise<CliTokenOutcome>
  /** Infinity while the lookup runs, so callers share it. */
  expiresAt: number
  settled: CliTokenOutcome | null
}

function lifetimeOf(outcome: CliTokenOutcome) {
  if (outcome.kind === 'token') return CLI_TOKEN_LIFETIME_MS
  if (outcome.kind === 'failed') return 0
  return CLI_MISSING_LIFETIME_MS
}

/**
 * CLI token lookups by provider, host and account, shared while they run and kept briefly after:
 * five minutes for a token, ten seconds for no sign-in, nothing for a failed run.
 */
export function createCliTokenCache(now: () => number) {
  const entries = new Map<string, CacheEntry>()

  function evictOldest() {
    while (entries.size > MAX_ENTRIES) {
      const oldest = entries.keys().next()
      if (oldest.done === true) return
      entries.delete(oldest.value)
    }
  }

  function lookup(
    key: { readonly provider: string; readonly host: string; readonly account: string | null },
    ask: () => Promise<CliTokenOutcome>,
  ) {
    const id = [key.provider, key.host, key.account ?? ''].join('\u0000')
    const existing = entries.get(id)
    if (existing && existing.expiresAt > now()) return existing.outcome
    const outcome = ask().catch(() => ({ kind: 'failed' }) satisfies CliTokenOutcome)
    const entry: CacheEntry = { host: key.host, outcome, expiresAt: Infinity, settled: null }
    entries.delete(id)
    entries.set(id, entry)
    evictOldest()
    void outcome.then((settled) => {
      entry.settled = settled
      entry.expiresAt = now() + lifetimeOf(settled)
    })
    return outcome
  }

  /** Forgets the lookups of `host` that handed over `rejectedToken`, so the next read asks again. */
  function invalidate(host: string, rejectedToken: string) {
    for (const [id, entry] of entries) {
      const settled = entry.settled
      if (entry.host === host && settled?.kind === 'token' && settled.token === rejectedToken) {
        entries.delete(id)
      }
    }
  }

  return { lookup, invalidate }
}
