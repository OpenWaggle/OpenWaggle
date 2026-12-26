import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'

const resolveProviderCredential = vi.fn()
vi.mock('../provider-credential-host', () => ({
  resolveProviderCredential: (...args: unknown[]) => resolveProviderCredential(...args),
}))

const { gitSignInFor } = await import('../git-host-sign-in')

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'acme',
  repository: 'app',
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
    resolveProviderCredential.mockResolvedValueOnce({ ok: false, code: 'not-authenticated' })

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
