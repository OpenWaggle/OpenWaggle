import { describe, expect, it } from 'vitest'
import { sourceControlTokenPage } from '../source-control-token-page'

describe('sourceControlTokenPage', () => {
  it('opens the new-token form on github.com and the token list on another GitHub host', () => {
    expect(sourceControlTokenPage('github', 'github.com')).toBe(
      'https://github.com/settings/personal-access-tokens/new',
    )
    expect(sourceControlTokenPage('github', 'ghe.corp.example')).toBe(
      'https://ghe.corp.example/settings/tokens',
    )
  })

  // Fails against `if (provider !== 'github') return null` in source-control-token-page.ts.
  it('opens a TanStack Source host’s token page', () => {
    expect(sourceControlTokenPage('tanstack-source', 'source.tanstack.com')).toBe(
      'https://source.tanstack.com/settings/tokens',
    )
    expect(sourceControlTokenPage('tanstack-source', 'src.corp.example')).toBe(
      'https://src.corp.example/settings/tokens',
    )
    expect(sourceControlTokenPage('tanstack-source', 'src-work')).toBeNull()
  })

  it('gives no link where the page is not certain', () => {
    // An SSH alias and an SSH port are not web addresses; GitLab tokens are not saved here.
    expect(sourceControlTokenPage('github', 'github-work')).toBeNull()
    expect(sourceControlTokenPage('github', 'git.corp.example:2222')).toBeNull()
    expect(sourceControlTokenPage('gitlab', 'gitlab.com')).toBeNull()
  })
})
