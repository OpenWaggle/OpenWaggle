import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearTokenLoginsForTests,
  type ProviderTokenLogin,
  tokenLoginFor,
} from '../provider-token-login'
import { listSourceControlHosts } from '../source-control-hosts-list'
import { memoryTokenStore } from './provider-credential-test-deps'
import { CLI_HOSTS, memoryAccess } from './source-control-settings-memory'

const SAVED_AT = Date.UTC(2026, 11, 20)

describe('the Source control hosts list', () => {
  it('merges CLI hosts with user choices, detected hosts and saved tokens, with each GitHub host credential', async () => {
    const { access } = memoryAccess({
      sourceControlHostProviders: { 'code.acme.io': 'github', 'bb.acme.io': 'unsupported' },
      sourceControlDetectedHostProviders: { 'git2.acme.io': 'gitlab' },
      sourceControlProjectDeclarations: {
        '/p': { approved: { 'decl.acme.io': 'gitlab' }, declined: {} },
        '/q': { approved: {}, declined: { 'nope.acme.io': 'github' } },
      },
    })

    const tokens = memoryTokenStore([
      { provider: 'github', host: 'code.acme.io', token: 'ghp_saved', savedAt: SAVED_AT },
      // No build saves a GitLab token; one in the store would sign nothing in (credential null).
      { provider: 'gitlab', host: 'git2.acme.io', token: 'glpat_stray', savedAt: SAVED_AT },
    ])
    const overview = await listSourceControlHosts(
      access,
      { readCliHosts: async () => CLI_HOSTS, isCliInstalled: async (cli) => cli === 'gh' },
      { tokens: async () => tokens, environment: () => ({ GH_TOKEN: 'ghp_env' }) },
    )

    expect(overview.cliInstalled).toEqual({ gh: true, glab: false, src: false })
    expect(overview.hosts).toEqual([
      {
        host: 'bb.acme.io',
        provider: null,
        source: 'user-choice',
        unsupported: true,
        cli: null,
        cliInstalled: false,
        accounts: [],
        credential: null,
      },
      {
        host: 'code.acme.io',
        provider: 'github',
        source: 'user-choice',
        unsupported: false,
        cli: 'gh',
        cliInstalled: true,
        accounts: [],
        credential: { savedTokenAt: SAVED_AT, inUse: { source: 'settings', account: null } },
      },
      {
        host: 'decl.acme.io',
        provider: 'gitlab',
        source: 'project-declaration',
        unsupported: false,
        cli: 'glab',
        cliInstalled: false,
        accounts: [],
        credential: null,
      },
      {
        host: 'git.acme.io',
        provider: 'gitlab',
        source: 'cli-sign-in',
        unsupported: false,
        cli: 'glab',
        cliInstalled: false,
        accounts: [{ login: 'jdoe', active: true }],
        credential: null,
      },
      {
        host: 'git2.acme.io',
        provider: 'gitlab',
        source: 'remote-refs',
        unsupported: false,
        cli: 'glab',
        cliInstalled: false,
        accounts: [],
        credential: null,
      },
      {
        host: 'github.com',
        provider: 'github',
        source: 'public-host',
        unsupported: false,
        cli: 'gh',
        cliInstalled: true,
        accounts: [
          { login: 'jdoe', active: true },
          { login: 'jdoe_acme', active: false },
        ],
        credential: {
          savedTokenAt: null,
          inUse: { source: 'environment', variable: 'GH_TOKEN', account: null },
        },
      },
    ])
  })

  afterEach(() => clearTokenLoginsForTests())

  it('names each token account once and keeps it, through the shared login cache', async () => {
    const { access } = memoryAccess({ sourceControlHostProviders: { 'code.acme.io': 'github' } })
    const tokens = memoryTokenStore([
      { provider: 'github', host: 'code.acme.io', token: 'ghp_saved', savedAt: SAVED_AT },
      // No build saves a GitLab token; one in the store would sign nothing in (credential null).
      { provider: 'gitlab', host: 'git2.acme.io', token: 'glpat_stray', savedAt: SAVED_AT },
    ])
    const tokenLogin = vi.fn<ProviderTokenLogin>(async (host) =>
      host === 'code.acme.io' ? { ok: true, login: 'acme-bot' } : { ok: false, message: 'no' },
    )
    const list = () =>
      listSourceControlHosts(
        access,
        { readCliHosts: async () => CLI_HOSTS, isCliInstalled: async () => true },
        { tokens: async () => tokens, environment: () => ({ GH_TOKEN: 'ghp_env' }) },
        { github: (host, token) => tokenLoginFor(host, token, tokenLogin) },
      )
    const inUse = (overview: Awaited<ReturnType<typeof list>>, host: string) =>
      overview.hosts.find((entry) => entry.host === host)?.credential?.inUse

    const named = await list()
    expect(inUse(named, 'code.acme.io')).toEqual({ source: 'settings', account: 'acme-bot' })
    // A refused token is listed without an account, and not asked about again for a while.
    expect(inUse(named, 'github.com')).toEqual({
      source: 'environment',
      variable: 'GH_TOKEN',
      account: null,
    })
    await list()
    expect(tokenLogin).toHaveBeenCalledTimes(2)
    // Without `tokenAccounts` (the agent's tool), nothing is named and nothing asked.
    const unnamed = await listSourceControlHosts(
      access,
      { readCliHosts: async () => CLI_HOSTS, isCliInstalled: async () => true },
      { tokens: async () => tokens, environment: () => ({ GH_TOKEN: 'ghp_env' }) },
    )
    expect(inUse(unnamed, 'code.acme.io')).toEqual({ source: 'settings', account: null })
    expect(tokenLogin).toHaveBeenCalledTimes(2)
  })
})
