import { inspect } from 'node:util'
import * as Redacted from 'effect/Redacted'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLI_MISSING,
  cliReply,
  fakeGh,
  githubHosts,
  memoryTokenStore,
  resolverDeps,
} from './provider-credential-test-deps'

const logged = vi.hoisted(() => {
  const calls: unknown[][] = []
  return { calls }
})

vi.mock('../../../logger', () => ({
  createLogger: () => {
    const record = (...args: unknown[]) => {
      logged.calls.push(args)
    }
    return { debug: record, info: record, warn: record, error: record }
  },
}))

const { createProviderCredentialResolver } = await import('../provider-credential')

const SECOND = 1000
const MINUTE = 60 * SECOND

function credentialOf(result: Awaited<ReturnType<typeof resolveWith>>) {
  if (!result.ok) throw new Error(`Expected a credential, got: ${result.message}`)
  return { ...result.credential, token: Redacted.value(result.credential.token) }
}

async function resolveWith(
  overrides: Parameters<typeof resolverDeps>[0],
  request: Partial<
    Parameters<ReturnType<typeof createProviderCredentialResolver>['resolve']>[0]
  > = {},
) {
  const { deps } = resolverDeps(overrides)
  return createProviderCredentialResolver(deps).resolve({
    provider: 'github',
    host: 'github.com',
    operation: 'read',
    ...request,
  })
}

beforeEach(() => {
  logged.calls.length = 0
})

describe('the Provider credential resolver', () => {
  it('uses a saved token before the environment and the gh sign-in, and gh last', async () => {
    const runCli = fakeGh({ active: cliReply('gho_cli\n') })
    const cliHosts = async () => githubHosts('github.com', [{ login: 'jdoe', active: true }])
    const saved = memoryTokenStore([
      { provider: 'github', host: 'github.com', token: 'ghp_saved', savedAt: 1 },
    ])
    const environment = () => ({ GH_TOKEN: 'ghp_env' })

    expect(
      credentialOf(await resolveWith({ tokens: async () => saved, environment, runCli, cliHosts })),
    ).toEqual({
      provider: 'github',
      host: 'github.com',
      token: 'ghp_saved',
      source: 'settings',
      account: null,
      environmentVariable: null,
      fellBackFrom: null,
    })
    expect(credentialOf(await resolveWith({ environment, runCli, cliHosts }))).toMatchObject({
      token: 'ghp_env',
      source: 'environment',
      environmentVariable: 'GH_TOKEN',
    })
    expect(runCli).not.toHaveBeenCalled()
    expect(credentialOf(await resolveWith({ runCli, cliHosts }))).toMatchObject({
      token: 'gho_cli',
      source: 'cli',
      account: 'jdoe',
    })
    expect(runCli).toHaveBeenCalledWith(
      'gh',
      ['auth', 'token', '--hostname', 'github.com'],
      '/home/me',
    )
  })

  it.each([
    { host: 'github.com', environment: { GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }, used: 'GH_TOKEN' },
    { host: 'github.com', environment: { GITHUB_TOKEN: 'b' }, used: 'GITHUB_TOKEN' },
    { host: 'acme.ghe.com', environment: { GH_TOKEN: 'a' }, used: 'GH_TOKEN' },
    {
      host: 'ghe.acme.io',
      environment: { GH_ENTERPRISE_TOKEN: 'e', GH_HOST: 'GHE.acme.io' },
      used: 'GH_ENTERPRISE_TOKEN',
    },
    // GH_ENTERPRISE_TOKEN belongs to the one host GH_HOST names; any other remote never gets it.
    { host: 'ghe.acme.io', environment: { GH_ENTERPRISE_TOKEN: 'e' }, used: null },
    {
      host: 'ghe.acme.io',
      environment: { GH_ENTERPRISE_TOKEN: 'e', GH_HOST: 'other.acme.io' },
      used: null,
    },
    { host: 'ghe.acme.io', environment: { GH_TOKEN: 'a' }, used: null },
    {
      host: 'github.com',
      environment: { GH_ENTERPRISE_TOKEN: 'e', GH_HOST: 'github.com' },
      used: null,
    },
  ])('reads $used from the environment for $host given $environment', async (row) => {
    const result = await resolveWith({ environment: () => row.environment }, { host: row.host })
    if (row.used === null) {
      expect(result).toMatchObject({ ok: false, source: 'cli' })
      return
    }
    expect(credentialOf(result)).toMatchObject({
      source: 'environment',
      environmentVariable: row.used,
    })
  })

  it('asks gh for the account remembered for the repository before the active account', async () => {
    const runCli = fakeGh({ work: cliReply('gho_work'), active: cliReply('gho_me') })
    const rememberedAccount = vi.fn(async (key: string) =>
      key === 'github.com/acme/app' ? 'work' : null,
    )
    const overrides = {
      runCli,
      rememberedAccount,
      cliHosts: async () =>
        githubHosts('github.com', [
          { login: 'me', active: true },
          { login: 'work', active: false },
        ]),
    }

    const remembered = await resolveWith(overrides, {
      repository: 'Acme/App',
      projectPath: '/work/app',
    })

    expect(credentialOf(remembered)).toMatchObject({ token: 'gho_work', account: 'work' })
    expect(runCli).toHaveBeenCalledWith(
      'gh',
      ['auth', 'token', '--hostname', 'github.com', '--user', 'work'],
      '/work/app',
    )
    expect(credentialOf(await resolveWith(overrides))).toMatchObject({ account: 'me' })
  })

  it('names the accounts gh gave no token for, and the variables that did not apply', async () => {
    const result = await resolveWith(
      {
        environment: () => ({ GH_ENTERPRISE_TOKEN: 'e', GH_HOST: 'other.acme.io' }),
        rememberedAccount: async () => 'work',
        cliHosts: async () =>
          githubHosts('ghe.acme.io', [
            { login: 'me', active: true },
            { login: 'work', active: false },
          ]),
      },
      { host: 'ghe.acme.io', repository: 'acme/app' },
    )

    expect(result).toEqual({
      ok: false,
      code: 'not-authenticated',
      source: 'cli',
      account: 'me',
      message:
        'No GitHub credential for ghe.acme.io: no token is saved in Settings, GH_ENTERPRISE_TOKEN is not set with GH_HOST=ghe.acme.io, and gh gave no token for the accounts work and me. Run `gh auth login --hostname ghe.acme.io`, or save a token in Settings > Connections > Source control.',
      attention: {
        kind: 'not-signed-in',
        provider: 'github',
        host: 'ghe.acme.io',
        cli: 'gh',
        environmentTokenIgnored: true,
        ignoredTokenVariables: ['GH_ENTERPRISE_TOKEN'],
      },
    })
  })

  it.each([
    {
      name: 'no gh',
      overrides: { runCli: fakeGh({ active: CLI_MISSING }) },
      request: {},
      expected: {
        code: 'cli-missing',
        source: 'cli',
        message:
          'No GitHub credential for github.com: no token is saved in Settings, GH_TOKEN and GITHUB_TOKEN are not set, and the gh CLI is not installed. Save a token in Settings > Connections > Source control, or install gh and run `gh auth login --hostname github.com`.',
        attention: { kind: 'cli-missing', provider: 'github', host: 'github.com', cli: 'gh' },
      },
    },
    {
      name: 'a saved token that does not open',
      overrides: {
        tokens: async () => memoryTokenStore([], new Error('sealed value ghp_secret did not open')),
      },
      request: {},
      expected: {
        code: 'not-authenticated',
        source: 'settings',
        message:
          'OpenWaggle could not open the GitHub token saved in Settings for github.com. Save it again in Settings > Connections > Source control.',
      },
    },
    {
      name: 'Settings that cannot be read',
      overrides: {
        rememberedAccount: async () => {
          throw new Error('database is locked')
        },
      },
      request: { repository: 'acme/app' },
      expected: {
        code: 'unknown',
        source: null,
        message:
          'OpenWaggle could not look up a GitHub credential. Try again, or check Settings > Connections > Source control.',
      },
    },
    {
      name: 'a host that is not a host name',
      overrides: {},
      request: { host: 'github.com;id' },
      expected: {
        code: 'invalid-target',
        source: null,
        message: 'This remote does not name a host OpenWaggle can send a credential to.',
      },
    },
    {
      // A GitLab token in the store, which no build saves, is never read.
      name: 'a provider without credential sources',
      overrides: {
        tokens: async () =>
          memoryTokenStore([
            { provider: 'gitlab', host: 'gitlab.com', token: 'glpat_stray', savedAt: 0 },
          ]),
      },
      request: { provider: 'gitlab' as const, host: 'gitlab.com' },
      expected: {
        code: 'unknown',
        source: null,
        message: 'OpenWaggle does not look up GitLab credentials for gitlab.com yet.',
      },
    },
  ])('fails with the source it used for $name', async ({ overrides, request, expected }) => {
    expect(await resolveWith(overrides, request)).toMatchObject({ ok: false, ...expected })
  })

  it('keeps a gh token five minutes and no sign-in ten seconds, and forgets a refused token', async () => {
    const runCli = fakeGh({ active: cliReply('gho_old') })
    const { deps, clock } = resolverDeps({ runCli })
    const resolver = createProviderCredentialResolver(deps)
    const request = { provider: 'github' as const, host: 'github.com', operation: 'read' as const }

    await resolver.resolve(request)
    clock.advance(4 * MINUTE)
    await resolver.resolve(request)
    expect(runCli).toHaveBeenCalledTimes(1)

    // A different token's refusal keeps the one the CLI handed over.
    resolver.invalidate('github.com', 'gho_other')
    await resolver.resolve(request)
    expect(runCli).toHaveBeenCalledTimes(1)

    runCli.mockResolvedValue(cliReply('gho_new'))
    const refused = await resolver.resolve(request)
    resolver.invalidate('GitHub.com', refused.ok ? refused.credential.token : '')
    expect(credentialOf(await resolver.resolve(request))).toMatchObject({ token: 'gho_new' })
    expect(runCli).toHaveBeenCalledTimes(2)

    clock.advance(5 * MINUTE + 1)
    runCli.mockResolvedValue(cliReply('', 1))
    await resolver.resolve(request)
    await resolver.resolve(request)
    expect(runCli).toHaveBeenCalledTimes(3)
    clock.advance(10 * SECOND + 1)
    await resolver.resolve(request)
    expect(runCli).toHaveBeenCalledTimes(4)
  })

  it('never shows a token in the credential, a failure or a log line', async () => {
    const token = 'gho_secret_token_value'
    const found = await resolveWith({ runCli: fakeGh({ active: cliReply(token) }) })
    if (!found.ok) throw new Error(found.message)
    const shown = [
      JSON.stringify(found),
      inspect(found, { depth: 5 }),
      inspect(found.credential.token),
    ]
    // gh printed a token but failed; a store that cannot open a token named it in its error.
    const failures = await Promise.all([
      resolveWith({ runCli: fakeGh({ active: cliReply(token, 1) }) }),
      resolveWith({ tokens: async () => memoryTokenStore([], new Error(`bad ${token}`)) }),
    ])

    for (const text of [...shown, ...failures.map((failure) => JSON.stringify(failure))]) {
      expect(text).not.toContain(token)
    }
    expect(logged.calls.length).toBeGreaterThan(0)
    expect(JSON.stringify(logged.calls)).not.toContain(token)
  })
})
