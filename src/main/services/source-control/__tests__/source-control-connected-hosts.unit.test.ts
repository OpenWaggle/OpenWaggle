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
