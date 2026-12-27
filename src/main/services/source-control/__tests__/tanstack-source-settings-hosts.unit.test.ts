import { describe, expect, it, vi } from 'vitest'
import type { SourceControlCli } from '@shared/types/source-control'
import type { SourceControlCliHosts } from '../cli-host-config'
import { connectedChangeRequestHosts, listSourceControlHosts } from '../source-control-hosts-list'
import { memoryTokenStore } from './provider-credential-test-deps'
import { memoryAccess } from './source-control-settings-memory'

/*
 * Settings > Connections > Source control and the Pull requests page's connected hosts with
 * TanStack Source (#702 pull request 5): a host src has a login for, and source.tanstack.com with
 * a saved token, each listed as GitHub hosts are, with the account its token signs in as.
 */

const SAVED_AT = Date.UTC(2026, 4, 1)

const CLI_HOSTS: SourceControlCliHosts = {
  github: [],
  gitlab: [],
  'tanstack-source': [{ host: 'forge.acme.io', accounts: [{ login: 'jdoe', active: true }] }],
}

function deps() {
  const isCliInstalled = vi.fn(async (cli: SourceControlCli) => cli === 'src')
  const tokens = memoryTokenStore([
    {
      provider: 'tanstack-source',
      host: 'source.tanstack.com',
      token: 'src_saved',
      savedAt: SAVED_AT,
    },
  ])
  return {
    cli: { readCliHosts: async () => CLI_HOSTS, isCliInstalled },
    credentials: { tokens: async () => tokens, environment: () => ({}) },
    isCliInstalled,
  }
}

describe('TanStack Source hosts in Settings', () => {
  it('lists a host src signs in to and a saved token, with where each credential comes from', async () => {
    const { access } = memoryAccess()
    const { cli, credentials } = deps()
    const tokenAccount = vi.fn(async () => 'jdoe-bot')

    const overview = await listSourceControlHosts(access, cli, credentials, {
      'tanstack-source': tokenAccount,
    })

    expect(overview.cliInstalled).toEqual({ gh: false, glab: false, src: true })
    expect(overview.hosts).toEqual([
      expect.objectContaining({
        host: 'forge.acme.io',
        provider: 'tanstack-source',
        source: 'cli-sign-in',
        cli: 'src',
        cliInstalled: true,
        accounts: [{ login: 'jdoe', active: true }],
        credential: { savedTokenAt: null, inUse: { source: 'cli', cli: 'src', account: 'jdoe' } },
      }),
      expect.objectContaining({
        host: 'source.tanstack.com',
        provider: 'tanstack-source',
        source: 'public-host',
        credential: {
          savedTokenAt: SAVED_AT,
          inUse: { source: 'settings', account: 'jdoe-bot' },
        },
      }),
    ])
    expect(tokenAccount).toHaveBeenCalledWith('source.tanstack.com', 'src_saved')
  })

  it('reads both on the Pull requests page, and checks src only, as its config lists a host', async () => {
    const { access } = memoryAccess()
    const { cli, credentials, isCliInstalled } = deps()

    await expect(connectedChangeRequestHosts(access, cli, credentials)).resolves.toEqual([
      { provider: 'tanstack-source', host: 'forge.acme.io' },
      { provider: 'tanstack-source', host: 'source.tanstack.com' },
    ])
    expect(isCliInstalled.mock.calls).toEqual([['src']])
  })
})
