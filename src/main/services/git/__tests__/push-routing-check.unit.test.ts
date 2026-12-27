import { describe, expect, it, vi } from 'vitest'

/* A push that presents the token, when the check of the repository's config cannot load. */

const { loadPullRequestToolsMock } = vi.hoisted(() => ({
  loadPullRequestToolsMock: vi.fn(async () => {
    throw new Error('pull-request-tools-module.js is missing')
  }),
}))

vi.mock('../../../adapters/pi/pull-request-tools/pull-request-tools-extension', () => ({
  loadPullRequestTools: loadPullRequestToolsMock,
}))

const { signInToPush } = await import('../push-routing-check')

const URL = 'https://source.example.test/@acme/app.git'

describe('signInToPush', () => {
  // push-routing-check.ts answered GITHUB_CHANGE_REQUESTS_UNAVAILABLE, a sentence about the pull
  // and merge request support, for a push the check could not run for.
  it('says it did not push with its token when the config check cannot load', async () => {
    const signIn = vi.fn(async () => ({
      credential: { host: 'source.example.test', token: 'tsp_Saved0Token' },
      advice: null,
    }))

    const { refusal } = await signInToPush('/repo', 'origin', URL, signIn)

    expect(refusal).toBe(
      "OpenWaggle could not check this repository's Git config, so it did not push with its token. Reinstalling may help.",
    )
  })

  it('loads nothing for a push that presents no token', async () => {
    loadPullRequestToolsMock.mockClear()
    const signIn = vi.fn(async () => ({ credential: null, advice: null }))

    await expect(signInToPush('/repo', 'origin', URL, signIn)).resolves.toMatchObject({
      refusal: null,
    })
    expect(loadPullRequestToolsMock).not.toHaveBeenCalled()
  })
})
