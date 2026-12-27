import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'

const resolveProviderCredential = vi.fn()
vi.mock('../provider-credential-host', () => ({
  resolveProviderCredential: (...args: unknown[]) => resolveProviderCredential(...args),
}))

const resolveLiveRemoteUrlRepository = vi.fn()
vi.mock('../working-tree-source-control', () => ({
  resolveLiveRemoteUrlRepository: (...args: unknown[]) => resolveLiveRemoteUrlRepository(...args),
}))
vi.mock('../source-control-runtime', () => ({ sourceControlSettingsAccess: () => ({}) }))

const { gitPushSignIn, gitSignInFor } = await import('../git-host-sign-in')

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'acme',
  repository: 'app',
}

/** Nothing saved or set, no `src` account for the host, nobody remembered for the repository. */
const NOBODY = { ok: false, code: 'not-authenticated', source: 'cli', account: null, message: '' }
const REFUSED = {
  ok: false,
  code: 'not-authenticated',
  message: 'OpenWaggle sends writes to acme/app as mona, and src gave no token for mona.',
}

describe('gitSignInFor', () => {
  // Work on this gave Git no credential for any provider.
  it("signs Git in to TanStack Source with the resolver's read credential", async () => {
    resolveProviderCredential.mockResolvedValueOnce({
      ok: true,
      credential: { token: Redacted.make('tsp_saved'), source: 'settings' },
    })

    expect(await gitSignInFor(SOURCE)).toEqual({
      credential: { host: 'source.example.test', token: 'tsp_saved' },
      advice: null,
    })
    expect(resolveProviderCredential).toHaveBeenCalledWith({
      provider: 'tanstack-source',
      host: 'source.example.test',
      operation: 'read',
      repository: 'acme/app',
    })
  })

  it('says how to sign in when TanStack Source has no credential', async () => {
    resolveProviderCredential.mockResolvedValueOnce(NOBODY)

    const signIn = await gitSignInFor(SOURCE)

    expect(signIn.credential).toBeNull()
    expect(signIn.advice).toContain('Settings > Connections > Source control')
    expect(signIn.advice).toContain('src auth login')
  })

  it("leaves GitHub and GitLab to Git's own sign-in", async () => {
    resolveProviderCredential.mockClear()
    for (const provider of ['github', 'gitlab'] as const) {
      expect(await gitSignInFor({ ...SOURCE, provider })).toEqual({
        credential: null,
        advice: null,
      })
    }
    expect(resolveProviderCredential).not.toHaveBeenCalled()
  })
})

describe('gitPushSignIn', () => {
  // push-service.ts pushed with Git's own sign-in only.
  it("signs a push to TanStack Source in with the resolver's write credential", async () => {
    resolveLiveRemoteUrlRepository.mockResolvedValueOnce({ repository: SOURCE })
    resolveProviderCredential.mockResolvedValueOnce({
      ok: true,
      credential: { token: Redacted.make('tsp_write'), source: 'settings' },
    })

    expect(await gitPushSignIn('/repo', 'https://source.example.test/@acme/app.git')).toEqual({
      credential: { host: 'source.example.test', token: 'tsp_write' },
      advice: null,
    })
    expect(resolveProviderCredential).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'write' }),
    )
  })

  it('leaves the push to Git, then says how to sign in, when the resolver has nothing', async () => {
    resolveLiveRemoteUrlRepository.mockResolvedValueOnce({ repository: SOURCE })
    resolveProviderCredential.mockResolvedValueOnce(NOBODY)

    const signIn = await gitPushSignIn('/repo', 'https://source.example.test/@acme/app.git')

    expect(signIn.credential).toBeNull()
    expect(signIn.advice).toContain('so Git pushed without one')
  })

  // git-host-sign-in.ts answered every refusal with `credential: null`, and the push ran on Git's
  // own sign-in, the keychain or the active `src` account.
  it.each([
    { name: 'a remembered account src gives no token for', source: 'cli', account: 'mona' },
    { name: 'a saved token that does not open', source: 'settings', account: null },
    { name: 'a lookup that failed', source: null, account: null },
  ])('stops a push with the resolver sentence for $name', async ({ source, account }) => {
    resolveLiveRemoteUrlRepository.mockResolvedValueOnce({ repository: SOURCE })
    resolveProviderCredential.mockResolvedValueOnce({ ...REFUSED, source, account })

    expect(await gitPushSignIn('/repo', 'https://source.example.test/@acme/app.git')).toEqual({
      credential: null,
      advice: null,
      refusal: REFUSED.message,
    })
  })

  it("still fetches on Git's own sign-in when the read credential is refused", async () => {
    resolveProviderCredential.mockResolvedValueOnce({ ...REFUSED, source: 'cli', account: 'mona' })

    expect(await gitSignInFor(SOURCE)).not.toHaveProperty('refusal')
  })

  it("keeps Git's own sign-in for a URL of another provider or of none", async () => {
    resolveProviderCredential.mockClear()
    resolveLiveRemoteUrlRepository
      .mockResolvedValueOnce({ repository: { ...SOURCE, provider: 'github' } })
      .mockResolvedValueOnce(null)

    for (const url of ['https://github.com/acme/app.git', 'https://git.example.test/app.git']) {
      expect(await gitPushSignIn('/repo', url)).toEqual({ credential: null, advice: null })
    }
    expect(resolveProviderCredential).not.toHaveBeenCalled()
  })
})
