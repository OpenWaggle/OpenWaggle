import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearTokenLoginsForTests, type ProviderTokenLogin } from '../provider-token-login'
import { checkedTokenRefusal, isDecidedProviderHost } from '../provider-token-check'
import { memoryAccess } from './source-control-settings-memory'

describe('checking a token before Settings saves it', () => {
  afterEach(() => clearTokenLoginsForTests())

  it('refuses a token the host rejects without repeating it, and remembers an accepted one', async () => {
    const tokenLogin = vi.fn<ProviderTokenLogin>(async (_host, token) =>
      token === 'ghp_good'
        ? { ok: true, login: 'acme-bot' }
        : {
            ok: false,
            message: 'GitHub did not accept this token. It may be incomplete, expired or revoked.',
          },
    )
    const check = checkedTokenRefusal({ github: tokenLogin }, async () => true)

    const refused = await check('github', 'code.acme.io', 'ghp_bad')
    expect(refused).toBe(
      'Not saved: GitHub did not accept this token. It may be incomplete, expired or revoked.',
    )
    expect(refused).not.toContain('ghp_bad')
    await expect(check('github', 'code.acme.io', 'ghp_good')).resolves.toBeNull()
    // A GitLab token is never sent to GitHub.
    await expect(check('gitlab', 'git.acme.io', 'glpat_x')).resolves.toBeNull()
    expect(tokenLogin).toHaveBeenCalledTimes(2)
    await expect(
      checkedTokenRefusal(
        {
          github: async () => {
            throw new Error('offline')
          },
        },
        async () => true,
      )('github', 'code.acme.io', 'ghp_good'),
    ).resolves.toBe('Not saved: OpenWaggle could not check the token with code.acme.io.')
  })

  it('sends a token only to a host decided as GitHub', async () => {
    const tokenLogin = vi.fn<ProviderTokenLogin>(async () => ({ ok: true, login: 'acme-bot' }))
    const { access } = memoryAccess({ sourceControlHostProviders: { 'code.acme.io': 'github' } })
    const check = checkedTokenRefusal({ github: tokenLogin }, (provider, host) =>
      isDecidedProviderHost(access, provider, host),
    )

    await expect(check('github', 'evil.example.com', 'ghp_good')).resolves.toBe(
      'Not saved: OpenWaggle sends a token only to a host it lists as GitHub. Add evil.example.com as a GitHub host first.',
    )
    expect(tokenLogin).not.toHaveBeenCalled()
    await expect(check('github', 'code.acme.io', 'ghp_good')).resolves.toBeNull()
    await expect(check('github', 'acme.ghe.com', 'ghp_good')).resolves.toBeNull()
    expect(tokenLogin).toHaveBeenCalledTimes(2)
  })

  it('counts every host Settings lists as GitHub, and none it lists as something else', async () => {
    const { access } = memoryAccess({
      sourceControlHostProviders: { 'not.acme.io': 'unsupported' },
      sourceControlDetectedHostProviders: { 'detected.acme.io': 'github', 'lab.acme.io': 'gitlab' },
      sourceControlProjectDeclarations: {
        '/repo': { approved: { 'declared.acme.io': 'github' }, declined: {} },
      },
    })
    const readCliHosts = async () => ({
      github: [
        { host: 'ghe.acme.io', accounts: [] },
        { host: 'not.acme.io', accounts: [] },
      ],
      gitlab: [],
      'tanstack-source': [],
    })
    const decided = (host: string) => isDecidedProviderHost(access, 'github', host, readCliHosts)

    await expect(decided('ghe.acme.io')).resolves.toBe(true)
    await expect(decided('declared.acme.io')).resolves.toBe(true)
    await expect(decided('detected.acme.io')).resolves.toBe(true)
    await expect(decided('lab.acme.io')).resolves.toBe(false)
    await expect(decided('unknown.acme.io')).resolves.toBe(false)
    await expect(decided('not.acme.io')).resolves.toBe(false)
  })
})

describe('checking a TanStack Source token', () => {
  afterEach(() => clearTokenLoginsForTests())

  it('asks only a host Settings lists as TanStack Source, and keeps a GitLab token unchecked', async () => {
    const tokenLogin = vi.fn<ProviderTokenLogin>(async () => ({ ok: true, login: 'jdoe' }))
    const { access } = memoryAccess({ sourceControlHostProviders: { 'code.acme.io': 'github' } })
    const readCliHosts = async () => ({
      github: [],
      gitlab: [],
      'tanstack-source': [{ host: 'forge.acme.io', accounts: [] }],
    })
    const check = checkedTokenRefusal({ 'tanstack-source': tokenLogin }, (provider, host) =>
      isDecidedProviderHost(access, provider, host, readCliHosts),
    )

    await expect(check('tanstack-source', 'code.acme.io', 'src_x')).resolves.toBe(
      'Not saved: OpenWaggle sends a token only to a host it lists as TanStack Source. Add code.acme.io as a TanStack Source host first.',
    )
    expect(tokenLogin).not.toHaveBeenCalled()
    await expect(check('tanstack-source', 'source.tanstack.com', 'src_x')).resolves.toBeNull()
    await expect(check('tanstack-source', 'forge.acme.io', 'src_x')).resolves.toBeNull()
    await expect(check('gitlab', 'git.acme.io', 'glpat_x')).resolves.toBeNull()
    expect(tokenLogin).toHaveBeenCalledTimes(2)
  })
})
