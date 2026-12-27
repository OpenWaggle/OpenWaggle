import * as Effect from 'effect/Effect'
import * as Redacted from 'effect/Redacted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type HostCredentialOverviewDeps,
  invalidateProviderCredential,
  removeSourceControlHostTokenOperation,
  resolveProviderCredential,
  saveSourceControlHostTokenOperation,
} from '../provider-credential-host'
import { memoryTokenStore } from './provider-credential-test-deps'

const GITLAB_REFUSAL =
  'OpenWaggle keeps no GitLab token: GitLab signs in through glab. Run glab auth login to sign in.'

function overviewDeps(store = memoryTokenStore()) {
  const deps: HostCredentialOverviewDeps = { tokens: async () => store, environment: () => ({}) }
  return { deps, store }
}

describe('saving a source-control token from Settings', () => {
  it('saves, replaces and removes the token of a GitHub host', async () => {
    const { deps, store } = overviewDeps()

    const saved = await Effect.runPromise(
      saveSourceControlHostTokenOperation(
        { provider: 'github', host: ' GitHub.com ', token: ' ghp_one\n' },
        deps,
      ),
    )
    expect(saved).toEqual({ ok: true })
    expect(await store.read('github', 'github.com')).toBe('ghp_one')

    await Effect.runPromise(
      saveSourceControlHostTokenOperation(
        { provider: 'github', host: 'github.com', token: 'ghp_two' },
        deps,
      ),
    )
    expect(await store.read('github', 'github.com')).toBe('ghp_two')

    await Effect.runPromise(
      removeSourceControlHostTokenOperation({ provider: 'github', host: 'github.com' }, deps),
    )
    expect(await store.list()).toEqual([])
  })

  it.each([
    {
      name: 'a token with spaces',
      input: { provider: 'github', host: 'github.com', token: 'ghp_one two' },
      message: 'That does not look like a token: a token is one word with no spaces.',
    },
    {
      name: 'an empty token',
      input: { provider: 'github', host: 'github.com', token: '  ' },
      message: 'Paste a token to save.',
    },
    {
      name: 'a host that is not a host name',
      input: { provider: 'github', host: 'github.com;id', token: 'ghp_one' },
      message: 'Choose a host name.',
    },
    {
      name: 'a GitLab token, since GitLab signs in through glab alone',
      input: { provider: 'gitlab', host: 'gitlab.com', token: 'glpat_one' },
      message: GITLAB_REFUSAL,
    },
    {
      name: 'a request without a provider',
      input: { host: 'github.com', token: 'ghp_one' },
      message: 'A token needs a provider and a host.',
    },
  ])('refuses $name without repeating the token', async ({ input, message }) => {
    const { deps, store } = overviewDeps()

    const result = await Effect.runPromise(saveSourceControlHostTokenOperation(input, deps))

    expect(result).toEqual({ ok: false, message })
    expect(JSON.stringify(result)).not.toContain(input.token.trim() || 'never')
    expect(await store.list()).toEqual([])
  })

  it('removes no GitLab token, since none is ever saved, and says why', async () => {
    const { deps } = overviewDeps()

    const result = await Effect.runPromise(
      removeSourceControlHostTokenOperation({ provider: 'gitlab', host: 'gitlab.com' }, deps),
    )

    expect(result).toEqual({ ok: false, message: GITLAB_REFUSAL })
  })

  it("says the store failed without the store's own words", async () => {
    const store = memoryTokenStore()
    const failing = {
      ...store,
      save: async () => {
        throw new Error('could not seal ghp_one')
      },
    }

    const result = await Effect.runPromise(
      saveSourceControlHostTokenOperation(
        { provider: 'github', host: 'github.com', token: 'ghp_one' },
        { tokens: async () => failing, environment: () => ({}) },
      ),
    )

    expect(result).toEqual({
      ok: false,
      message: 'OpenWaggle could not save the token for github.com.',
    })
  })

  it('keeps a token only once the host accepts it', async () => {
    const { deps, store } = overviewDeps()
    const checkToken = vi.fn(async (_provider: string, _host: string, token: string) =>
      token === 'ghp_good'
        ? null
        : 'Not saved: GitHub did not accept this token. It may be incomplete, expired or revoked.',
    )
    const checked = { ...deps, checkToken }

    const refused = await Effect.runPromise(
      saveSourceControlHostTokenOperation(
        { provider: 'github', host: 'github.com', token: 'ghp_bad' },
        checked,
      ),
    )
    const saved = await Effect.runPromise(
      saveSourceControlHostTokenOperation(
        { provider: 'github', host: 'github.com', token: 'ghp_good' },
        checked,
      ),
    )

    expect(refused).toEqual({
      ok: false,
      message:
        'Not saved: GitHub did not accept this token. It may be incomplete, expired or revoked.',
    })
    expect(saved).toEqual({ ok: true })
    expect(checkToken.mock.calls).toEqual([
      ['github', 'github.com', 'ghp_bad'],
      ['github', 'github.com', 'ghp_good'],
    ])
    expect(await store.read('github', 'github.com')).toBe('ghp_good')
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("the Session Host's Provider credential", () => {
  it("reads a token from the Session Host's own environment when none is saved", async () => {
    vi.stubEnv('GH_TOKEN', 'ghp_from_host_environment')

    const result = await resolveProviderCredential({
      provider: 'github',
      host: 'github.com',
      operation: 'read',
    })

    if (!result.ok) throw new Error(result.message)
    expect(result.credential.source).toBe('environment')
    expect(result.credential.environmentVariable).toBe('GH_TOKEN')
    expect(Redacted.value(result.credential.token)).toBe('ghp_from_host_environment')
    // An environment token is read on each request, so a refusal has nothing to forget.
    invalidateProviderCredential('github.com', result.credential.token)
    vi.stubEnv('GH_TOKEN', 'ghp_rotated')
    const again = await resolveProviderCredential({
      provider: 'github',
      host: 'github.com',
      operation: 'read',
    })
    expect(again.ok && Redacted.value(again.credential.token)).toBe('ghp_rotated')
  })
})
