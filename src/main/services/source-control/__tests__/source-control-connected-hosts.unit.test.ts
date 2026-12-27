import { describe, expect, it } from 'vitest'
import { connectedChangeRequestHosts } from '../source-control-hosts-list'
import { memoryTokenStore } from './provider-credential-test-deps'
import { memoryAccess } from './source-control-settings-memory'

/*
 * The hosts the Pull requests page reads (#743). change-request-page-live-backend.ts listed every
 * host with a provider and always added github.com, so a person with no account searched GitHub
 * at every window start, every 5 minutes and on every change.
 */

const SAVED_AT = Date.UTC(2026, 11, 20)
const NO_CLI = {
  readCliHosts: async () => ({ github: [], gitlab: [], 'tanstack-source': [] }),
  isCliInstalled: async () => false,
}

function hostsWith(input: {
  readonly saved?: readonly { readonly host: string }[]
  readonly environment?: Readonly<Record<string, string>>
}) {
  const { access } = memoryAccess({
    sourceControlHostProviders: { 'code.acme.io': 'github', 'git.acme.io': 'github' },
  })
  const tokens = memoryTokenStore(
    (input.saved ?? []).map(({ host }) => ({
      provider: 'github' as const,
      host,
      token: 'ghp_saved',
      savedAt: SAVED_AT,
    })),
  )
  return connectedChangeRequestHosts(access, NO_CLI, {
    tokens: async () => tokens,
    environment: () => input.environment ?? {},
  })
}

describe('the hosts the Pull requests page reads', () => {
  it('are none when no host has a credential, github.com included', async () => {
    await expect(hostsWith({})).resolves.toEqual([])
  })

  it('are the hosts with a credential in use', async () => {
    await expect(hostsWith({ saved: [{ host: 'code.acme.io' }] })).resolves.toEqual([
      { provider: 'github', host: 'code.acme.io' },
    ])
  })

  it('take github.com when only an environment token names it', async () => {
    await expect(hostsWith({ environment: { GH_TOKEN: 'ghp_env' } })).resolves.toEqual([
      { provider: 'github', host: 'github.com' },
    ])
  })
})

/*
 * A GitLab host has no credential OpenWaggle resolves (glab keeps its own sign-in), so
 * source-control-hosts-list.ts dropped every one and the page said no host was connected while
 * Settings showed it signed in (found with the fake glab, #702 stage 3).
 */
function gitlabHosts(input: {
  readonly accounts: readonly { readonly login: string; readonly active: boolean }[]
  readonly installed: boolean
}) {
  const { access } = memoryAccess({})
  return connectedChangeRequestHosts(
    access,
    {
      readCliHosts: async () => ({
        github: [],
        gitlab: [{ host: 'gitlab.acme.io', sshHost: null, accounts: input.accounts }],
        'tanstack-source': [],
      }),
      isCliInstalled: async () => input.installed,
    },
    { tokens: async () => memoryTokenStore([]), environment: () => ({}) },
  )
}

describe('the GitLab hosts the Pull requests page reads', () => {
  it('take a host glab is signed in to', async () => {
    await expect(
      gitlabHosts({ accounts: [{ login: 'mona', active: true }], installed: true }),
    ).resolves.toEqual([{ provider: 'gitlab', host: 'gitlab.acme.io' }])
  })

  it('leave out a host glab lists without a sign-in', async () => {
    await expect(gitlabHosts({ accounts: [], installed: true })).resolves.toEqual([])
  })

  it('leave out every host when glab is not installed', async () => {
    await expect(
      gitlabHosts({ accounts: [{ login: 'mona', active: true }], installed: false }),
    ).resolves.toEqual([])
  })
})
