import type { SourceControlHostEntry } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SourceControlHostMeta } from '../SourceControlHostMeta'

const LONG_LOGIN = 'a-really-long-github-login-for-testing'

function entry(credential: SourceControlHostEntry['credential']) {
  const value: SourceControlHostEntry = {
    host: 'github.com',
    provider: 'github',
    source: 'public-host',
    cli: 'gh',
    unsupported: false,
    cliInstalled: true,
    accounts: [{ login: LONG_LOGIN, active: true }],
    credential,
  }
  return value
}

describe("a Source control host row's second line", () => {
  it('cuts a long login and keeps the whole login in its title', () => {
    render(
      <SourceControlHostMeta
        entry={entry({ savedTokenAt: null, inUse: { source: 'cli', cli: 'gh', account: null } })}
      />,
    )

    const login = screen.getByTitle(`@${LONG_LOGIN}`)
    expect(login).toHaveTextContent(/^@a-really-long-github-lo…$/u)
  })

  it('writes a token variable as code and says the token has no known account yet', () => {
    render(
      <SourceControlHostMeta
        entry={entry({
          savedTokenAt: null,
          inUse: { source: 'environment', variable: 'GH_TOKEN', account: null },
        })}
      />,
    )

    expect(screen.getByText('GH_TOKEN').tagName).toBe('CODE')
    expect(screen.getByText(/from the environment/u)).toBeInTheDocument()
  })

  it('says when a token whose account is not known yet was saved', () => {
    const savedAt = new Date(new Date().getFullYear(), 0, 5).getTime()
    render(
      <SourceControlHostMeta
        entry={entry({ savedTokenAt: savedAt, inUse: { source: 'settings', account: null } })}
      />,
    )

    const saved = screen.getByText(/^Token saved /u)
    // This year's date leaves the year out; the title has the full date and time.
    expect(saved.textContent).not.toContain(String(new Date().getFullYear()))
    expect(saved).toHaveAttribute('title', expect.stringMatching(/^Saved /u))
  })

  it('calls an ignored public host Ignored with its built-in provider instead of claiming it is none of them', () => {
    render(
      <SourceControlHostMeta
        entry={{
          host: 'source.tanstack.com',
          provider: null,
          source: 'user-choice',
          cli: null,
          unsupported: true,
          cliInstalled: false,
          accounts: [],
          credential: null,
        }}
      />,
    )

    expect(screen.getByText('Ignored')).toBeInTheDocument()
    expect(screen.getByText('TanStack Source public host')).toBeInTheDocument()
    expect(screen.queryByText('Not GitHub, GitLab or TanStack Source')).toBeNull()
  })
})
