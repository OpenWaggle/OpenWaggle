import type { SourceControlProviderId } from '@shared/types/change-request'
import { vi } from 'vitest'
import type { CliResult } from '../../../adapters/source-control/cli-runner'
import type { ProviderTokenStore } from '../../../ports/provider-token-store'
import type { SourceControlCliHosts } from '../cli-host-config'
import type { ProviderCredentialDeps } from '../provider-credential'

interface StoredToken {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly token: string
  readonly savedAt: number
}

/** The token store in memory; `unreadable` makes every read fail as a sealed value that does not open. */
export function memoryTokenStore(initial: readonly StoredToken[] = [], unreadable?: Error) {
  const tokens = new Map(initial.map((entry) => [`${entry.provider}/${entry.host}`, entry]))
  const store: ProviderTokenStore = {
    list: async () =>
      [...tokens.values()].map(({ provider, host, savedAt }) => ({ provider, host, savedAt })),
    read: async (provider, host) => {
      if (unreadable) throw unreadable
      return tokens.get(`${provider}/${host}`)?.token ?? null
    },
    save: async (provider, host, token) => {
      tokens.set(`${provider}/${host}`, { provider, host, token, savedAt: Date.now() })
    },
    remove: async (provider, host) => {
      tokens.delete(`${provider}/${host}`)
    },
  }
  return store
}

export function cliReply(stdout: string, code = 0) {
  const reply: CliResult = { stdout, stderr: '', code, missing: false }
  return reply
}

export const CLI_NOT_SIGNED_IN: CliResult = {
  stdout: '',
  stderr: 'no oauth token found for the host',
  code: 1,
  missing: false,
}

export const CLI_MISSING: CliResult = { stdout: '', stderr: '', code: 1, missing: true }

/** A gh that answers `gh auth token` by the account asked for (`active` when none is). */
export function fakeGh(replies: Readonly<Record<string, CliResult>>) {
  return vi.fn(async (_command: string, args: readonly string[], _cwd: string) => {
    const user = args.indexOf('--user')
    const account = user === -1 ? 'active' : (args[user + 1] ?? 'active')
    return replies[account] ?? CLI_NOT_SIGNED_IN
  })
}

export function githubHosts(
  host: string,
  accounts: readonly { readonly login: string; readonly active: boolean }[],
) {
  const hosts: SourceControlCliHosts = {
    github: [{ host, accounts }],
    gitlab: [],
    'tanstack-source': [],
  }
  return hosts
}

/** Resolver deps with nothing saved, an empty environment and a gh with no sign-in. */
export function resolverDeps(overrides: Partial<ProviderCredentialDeps> = {}) {
  let now = 0
  const clock = {
    advance: (milliseconds: number) => {
      now += milliseconds
    },
  }
  const store = memoryTokenStore()
  const deps: ProviderCredentialDeps = {
    tokens: async () => store,
    environment: () => ({}),
    cliHosts: async () => ({ github: [], gitlab: [], 'tanstack-source': [] }),
    runCli: fakeGh({}),
    rememberedAccount: async () => null,
    defaultCwd: () => '/home/me',
    now: () => now,
    ...overrides,
  }
  return { deps, clock }
}
