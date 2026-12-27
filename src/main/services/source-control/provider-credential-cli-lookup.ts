import type { SourceControlProviderAccount } from '@shared/types/source-control'
import type { ProviderCredentialDeps, ProviderCredentialRequest } from './provider-credential'
import {
  accountsToAsk,
  askCli,
  cliOutdatedMessage,
  type createCliTokenCache,
  type ProviderCliRules,
  writeAccountMessage,
} from './provider-credential-cli'
import {
  inapplicableProviderTokenVariables,
  type ProviderCredentialEnvironment,
  providerEnvironmentLack,
} from './provider-credential-environment'
import { failure, success } from './provider-credential-result'
import { cliMissingMessage, notSignedInMessage } from './provider-credential-text'

/* The provider CLI as a Provider credential source (ADR 0098), and the accounts it may act as. */

/** One CLI lookup: the request, its host's CLI and what the CLI holds for it. */
interface CliLookup {
  readonly request: ProviderCredentialRequest
  readonly host: string
  readonly rules: ProviderCliRules
  readonly environment: ProviderCredentialEnvironment
  readonly accounts: readonly SourceControlProviderAccount[]
  /** The account remembered for the repository; a write is sent as no other. */
  readonly remembered: string | null
}

/** No CLI token: which account was asked and why none came, naming no account it was not. */
function cliFailure(lookup: CliLookup, tried: readonly string[], outdated: string | null) {
  const { request, host, rules, environment } = lookup
  const { provider } = request
  if (outdated !== null) {
    return failure('not-authenticated', cliOutdatedMessage(rules.cli, host, outdated), {
      source: 'cli',
      account: outdated,
    })
  }
  const ignored = inapplicableProviderTokenVariables(provider, host, environment)
  const attention = {
    kind: 'not-signed-in' as const,
    provider,
    host,
    cli: rules.cli,
    environmentTokenIgnored: ignored.length > 0,
    ignoredTokenVariables: ignored,
  }
  const writeAs = request.operation === 'write' ? lookup.remembered : null
  if (writeAs !== null) {
    const held = lookup.accounts.some((account) => account.login === writeAs)
    return failure('not-authenticated', writeAccountMessage(rules.cli, host, writeAs, held), {
      source: 'cli',
      account: writeAs,
      attention,
    })
  }
  const missing = {
    provider,
    host,
    environmentLack: providerEnvironmentLack(provider, host, environment),
  }
  return failure('not-authenticated', notSignedInMessage(missing, tried), {
    source: 'cli',
    account: tried.at(-1) ?? null,
    attention,
  })
}

function cliCredential(
  lookup: Omit<CliLookup, 'accounts' | 'remembered'>,
  login: string | null,
  remembered: string | null,
  token: string,
) {
  const { request, host } = lookup
  return success(
    {
      provider: request.provider,
      host,
      source: 'cli',
      account: login,
      environmentVariable: null,
      fellBackFrom: remembered !== null && login !== remembered ? remembered : null,
    },
    token,
  )
}

/** No CLI to ask; `login` is the account it was to be asked for, null for its active one. */
function cliMissingFailure(
  lookup: Omit<CliLookup, 'accounts' | 'remembered'>,
  login: string | null,
) {
  const { request, host, rules, environment } = lookup
  const { provider } = request
  const missing = {
    provider,
    host,
    environmentLack: providerEnvironmentLack(provider, host, environment),
  }
  return failure('cli-missing', cliMissingMessage(missing), {
    source: 'cli',
    account: login,
    attention: { kind: 'cli-missing', provider, host, cli: rules.cli },
  })
}

/**
 * The accounts one lookup asks, and whether it asks the CLI's active account without naming it. A
 * read pinned to one account asks that account only, and is no fallback from the remembered one.
 */
function accountsFor(
  request: ProviderCredentialRequest,
  accounts: readonly SourceControlProviderAccount[],
  remembered: string | null,
) {
  const pinned = request.operation === 'read' ? (request.account ?? null) : null
  if (pinned !== null) {
    const only = accounts.filter((account) => account.login === pinned)
    return { pinned, candidates: only, asksActive: false }
  }
  const candidates = accountsToAsk(accounts, remembered, request.operation)
  const asksActive =
    candidates.length === 0 && (request.operation === 'read' || remembered === null)
  return { pinned, candidates, asksActive }
}

/**
 * The provider CLI's token for the account remembered for the repository, then, for a read only,
 * its active account. A write with a remembered account asks that account only, and none when the
 * CLI no longer holds it (ADR 0048).
 */
export async function credentialFromCli(
  deps: ProviderCredentialDeps,
  cache: ReturnType<typeof createCliTokenCache>,
  lookup: Omit<CliLookup, 'accounts' | 'remembered'>,
) {
  const { request, host, rules } = lookup
  const { provider } = request
  const accounts = rules.accounts(await deps.cliHosts(), host)
  const remembered = request.repository
    ? await deps.rememberedAccount(`${host}/${request.repository}`.toLowerCase())
    : null
  const { pinned, candidates, asksActive } = accountsFor(request, accounts, remembered)
  const cwd = request.projectPath ?? deps.defaultCwd()
  const tried: string[] = []
  let outdated: string | null = null
  for (const candidate of asksActive ? [null] : candidates) {
    const login = candidate?.login ?? null
    // The active account is asked without --user, as gh's own choice, which older gh also knows.
    const asked = candidate?.active === true ? null : login
    const outcome = await cache.lookup({ provider, host, account: login }, () =>
      askCli(deps, rules, { host, login: asked, cwd }),
    )
    if (outcome.kind === 'token') {
      return cliCredential(lookup, login, pinned === null ? remembered : null, outcome.token)
    }
    if (outcome.kind === 'cli-missing') return cliMissingFailure(lookup, login)
    if (outcome.kind === 'cli-outdated') outdated = login
    if (login !== null) tried.push(login)
  }
  return cliFailure({ ...lookup, accounts, remembered }, tried, outdated)
}
