import * as Redacted from 'effect/Redacted'
import { describe, expect, it } from 'vitest'
import type { ProviderCredential } from '../provider-credential'
import { providerCredentialShellEnvironment } from '../provider-credential-environment'
import { providerCredentialAccessHint } from '../provider-credential-hint'

function credential(overrides: Partial<ProviderCredential> = {}) {
  const value: ProviderCredential = {
    provider: 'github',
    host: 'github.com',
    token: Redacted.make('gho_secret'),
    source: 'cli',
    account: 'jdoe',
    environmentVariable: null,
    fellBackFrom: null,
    ...overrides,
  }
  return value
}

describe('the Provider credential access hint', () => {
  it.each([
    {
      use: credential(),
      hint: 'OpenWaggle used the gh account jdoe for github.com. If another account can see it, pick that account in Settings > Connections > Source control.',
    },
    // A read on gh's active account in place of the remembered one says which it stood in for.
    {
      use: credential({ fellBackFrom: 'jdoe_acme' }),
      hint: 'OpenWaggle used the gh account jdoe for github.com. The account picked for this repository, jdoe_acme, has no gh sign-in on this computer: sign it in with gh to use it. If another account can see it, pick that account in Settings > Connections > Source control.',
    },
    {
      use: credential({ account: null }),
      hint: 'OpenWaggle used the active gh account for github.com. If another account can see it, pick that account in Settings > Connections > Source control.',
    },
    {
      use: credential({ source: 'settings', account: null, host: 'ghe.acme.io' }),
      hint: 'OpenWaggle used the token saved in Settings for ghe.acme.io, which comes before any gh account. If another account can see it, replace the token in Settings > Connections > Source control.',
    },
    // An environment token outranks the account remembered for the repository, so it says so.
    {
      use: credential({ source: 'environment', account: null, environmentVariable: 'GH_TOKEN' }),
      hint: "OpenWaggle used GH_TOKEN from the Session Host's environment for github.com, which outranks the account picked for this repository in Settings > Connections > Source control. If another account can see it, change or unset GH_TOKEN.",
    },
    // GitLab runs on glab's own sign-in: Settings picks no GitLab account (ADR 0109).
    {
      use: credential({ provider: 'gitlab', host: 'gitlab.example.test', account: 'mona' }),
      hint: "OpenWaggle used the glab account mona for gitlab.example.test. GitLab calls use glab's own sign-in, which Settings does not change: if another account has access, run `glab auth login --hostname gitlab.example.test` as that account.",
    },
    {
      use: credential({ provider: 'gitlab', host: 'gitlab.example.test', account: null }),
      hint: 'glab named no account signed in to gitlab.example.test, so GitLab may have answered an anonymous caller. Run `glab auth login --hostname gitlab.example.test` as an account that has access.',
    },
  ])('names the $use.source source and its account', ({ use, hint }) => {
    expect(providerCredentialAccessHint(use)).toBe(hint)
    expect(providerCredentialAccessHint(use)).not.toContain('gho_secret')
  })
})

describe("a Run's shell environment for a credential", () => {
  it.each([
    { name: 'github.com', use: credential(), shell: {}, variables: ['GH_TOKEN'] },
    {
      name: 'a GitHub Enterprise Cloud host',
      use: credential({ host: 'acme.ghe.com' }),
      shell: { GH_TOKEN: '' },
      variables: ['GH_TOKEN'],
    },
    // GH_ENTERPRISE_TOKEN needs GH_HOST, which would move every gh command in the shell.
    {
      name: 'an Enterprise Server host',
      use: credential({ host: 'ghe.acme.io' }),
      shell: {},
      variables: [],
    },
    {
      name: 'a shell with GH_TOKEN',
      use: credential(),
      shell: { GH_TOKEN: 'mine' },
      variables: [],
    },
    {
      name: 'a shell with GITHUB_TOKEN',
      use: credential(),
      shell: { GITHUB_TOKEN: 'mine' },
      variables: [],
    },
    {
      name: 'GitLab',
      use: credential({ provider: 'gitlab', host: 'gitlab.com' }),
      shell: {},
      variables: [],
    },
    // gh sends GH_TOKEN to the host GH_HOST names, so a github.com token must not go there.
    {
      name: 'a shell whose GH_HOST names another host',
      use: credential(),
      shell: { GH_HOST: 'acme.ghe.com' },
      variables: [],
    },
    {
      name: 'a shell whose GH_HOST names the same host',
      use: credential({ host: 'acme.ghe.com' }),
      shell: { GH_HOST: 'ACME.ghe.com' },
      variables: ['GH_TOKEN'],
    },
  ])('gives $variables for $name', ({ use, shell, variables }) => {
    const given = providerCredentialShellEnvironment(use, shell)

    expect(given.map((variable) => variable.name)).toEqual(variables)
    for (const variable of given) expect(Redacted.value(variable.value)).toBe('gho_secret')
    expect(JSON.stringify(given)).not.toContain('gho_secret')
  })
})
