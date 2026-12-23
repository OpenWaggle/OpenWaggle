import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearTokenLoginsForTests,
  type ProviderTokenLogin,
  TOKEN_LOGIN_RETRY_MS,
  tokenLoginFor,
} from '../provider-token-login'

describe('the account a token signs in as', () => {
  afterEach(() => clearTokenLoginsForTests())

  it('asks the host once for callers asking at once, then answers from what it heard', async () => {
    const tokenLogin = vi.fn<ProviderTokenLogin>(async () => ({ ok: true, login: 'acme-bot' }))

    const both = await Promise.all([
      tokenLoginFor('github.com', 'ghp_a', tokenLogin),
      tokenLoginFor('github.com', 'ghp_a', tokenLogin),
    ])
    const later = await tokenLoginFor('github.com', 'ghp_a', tokenLogin)

    expect([...both, later]).toEqual(['acme-bot', 'acme-bot', 'acme-bot'])
    expect(tokenLogin).toHaveBeenCalledOnce()
  })

  it('does not ask again about a refused token until the retry time passes', async () => {
    const tokenLogin = vi.fn<ProviderTokenLogin>(async () => ({
      ok: false,
      message: 'GitHub rejected the token (401 Bad credentials).',
    }))
    let now = 1_000

    await tokenLoginFor('github.com', 'ghp_old', tokenLogin, () => now)
    await expect(tokenLoginFor('github.com', 'ghp_old', tokenLogin, () => now)).resolves.toBeNull()
    expect(tokenLogin).toHaveBeenCalledOnce()

    now += TOKEN_LOGIN_RETRY_MS
    await tokenLoginFor('github.com', 'ghp_old', tokenLogin, () => now)
    expect(tokenLogin).toHaveBeenCalledTimes(2)
  })
})
