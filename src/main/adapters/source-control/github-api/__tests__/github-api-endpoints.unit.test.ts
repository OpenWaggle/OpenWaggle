import { describe, expect, it } from 'vitest'
import { githubApiEndpoints } from '../github-api-endpoints'

describe('githubApiEndpoints', () => {
  it('puts github.com on api.github.com', () => {
    expect(githubApiEndpoints('GitHub.com')).toEqual({
      host: 'github.com',
      kind: 'github.com',
      restBase: 'https://api.github.com',
      graphqlUrl: 'https://api.github.com/graphql',
      origin: 'https://api.github.com',
    })
  })

  it('puts a data-residency host on its api subdomain', () => {
    expect(githubApiEndpoints('octo.ghe.com')).toMatchObject({
      kind: 'ghe.com',
      restBase: 'https://api.octo.ghe.com',
      graphqlUrl: 'https://api.octo.ghe.com/graphql',
    })
  })

  it('puts GitHub Enterprise Server under /api/v3 and /api/graphql and keeps its port', () => {
    expect(githubApiEndpoints('git.example.com')).toMatchObject({
      kind: 'enterprise-server',
      restBase: 'https://git.example.com/api/v3',
      graphqlUrl: 'https://git.example.com/api/graphql',
    })
    expect(githubApiEndpoints('git.example.com:8443')).toMatchObject({
      host: 'git.example.com:8443',
      restBase: 'https://git.example.com:8443/api/v3',
      graphqlUrl: 'https://git.example.com:8443/api/graphql',
      origin: 'https://git.example.com:8443',
    })
  })

  it('refuses text that is not a host name', () => {
    for (const host of [
      '',
      'evil.com/path',
      'user@github.com',
      'a b',
      'https://github.com',
      '.ghe.com:x',
    ]) {
      expect(githubApiEndpoints(host)).toBeNull()
    }
  })
})
