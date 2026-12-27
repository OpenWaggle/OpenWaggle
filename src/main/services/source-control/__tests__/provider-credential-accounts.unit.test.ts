import * as Redacted from 'effect/Redacted'
import { describe, expect, it } from 'vitest'
import { createProviderCredentialResolver } from '../provider-credential'
import {
  CLI_MISSING,
  cliReply,
  fakeGh,
  githubHosts,
  resolverDeps,
} from './provider-credential-test-deps'

function credentialOf(result: Awaited<ReturnType<typeof resolveWith>>) {
  if (!result.ok) throw new Error(`Expected a credential, got: ${result.message}`)
  return { ...result.credential, token: Redacted.value(result.credential.token) }
}

function resolveWith(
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

// ADR 0048: a write is never sent as another account than the one remembered for the repository.
describe('the Provider credential resolver for a repository with a remembered account', () => {
  // provider-credential-cli-lookup.ts answered a missing CLI with `account: null` whichever
  // account it was to ask, so a push could not tell a remembered account from nobody.
  it('names the account a missing CLI was to be asked for, and none for its active one', async () => {
    const missing = { runCli: fakeGh({ active: CLI_MISSING, work: CLI_MISSING }) }
    const remembered = await resolveWith(
      {
        ...missing,
        rememberedAccount: async () => 'work',
        cliHosts: async () => githubHosts('github.com', [{ login: 'work', active: false }]),
      },
      { operation: 'write', repository: 'acme/app' },
    )

    expect(remembered).toMatchObject({ code: 'cli-missing', account: 'work' })
    expect(await resolveWith(missing)).toMatchObject({ code: 'cli-missing', account: null })
  })

  it('falls back to the active account for a read only, and says so', async () => {
    const remembered = (held: boolean) => ({
      runCli: fakeGh({ active: cliReply('gho_me') }),
      rememberedAccount: async () => 'work',
      cliHosts: async () =>
        githubHosts('github.com', [
          { login: 'me', active: true },
          ...(held ? [{ login: 'work', active: false }] : []),
        ]),
    })
    const writeFailure = (because: string) => ({
      ok: false,
      code: 'not-authenticated',
      source: 'cli',
      account: 'work',
      message: `OpenWaggle did not send this change to github.com: ${because}, which is picked for this repository, and a change is never sent as another account. Run \`gh auth login --hostname github.com\` as work, or pick another account in Settings > Connections > Source control.`,
    })

    for (const held of [true, false]) {
      const read = await resolveWith(remembered(held), { repository: 'acme/app' })
      expect(credentialOf(read)).toMatchObject({ account: 'me', fellBackFrom: 'work' })
    }
    expect(
      await resolveWith(remembered(true), { repository: 'acme/app', operation: 'write' }),
    ).toMatchObject(writeFailure('gh gave no token for the account work'))
    expect(
      await resolveWith(remembered(false), { repository: 'acme/app', operation: 'write' }),
    ).toMatchObject(writeFailure('gh is no longer signed in to the account work'))
    // A write with no remembered account uses the active one, as gh itself would.
    const unremembered = { ...remembered(true), rememberedAccount: async () => null }
    expect(
      credentialOf(await resolveWith(unremembered, { repository: 'acme/app', operation: 'write' })),
    ).toMatchObject({ account: 'me', fellBackFrom: null })
  })

  it('asks gh for the one account a read names, as no fallback, and never for a write', async () => {
    const runCli = fakeGh({ active: cliReply('gho_me'), work: cliReply('gho_work') })
    const overrides = {
      runCli,
      rememberedAccount: async () => 'me',
      cliHosts: async () =>
        githubHosts('github.com', [
          { login: 'me', active: true },
          { login: 'work', active: false },
        ]),
    }

    const read = await resolveWith(overrides, { repository: 'acme/app', account: 'work' })
    expect(credentialOf(read)).toMatchObject({
      token: 'gho_work',
      account: 'work',
      fellBackFrom: null,
    })
    // A write ignores the account a read would try: it goes out as the remembered one.
    const write = await resolveWith(overrides, {
      repository: 'acme/app',
      operation: 'write',
      account: 'work',
    })
    expect(credentialOf(write)).toMatchObject({ account: 'me' })
    // An account gh does not hold gives no token rather than another account's.
    expect(await resolveWith(overrides, { repository: 'acme/app', account: 'gone' })).toMatchObject(
      { ok: false, code: 'not-authenticated' },
    )
  })

  it('tells a gh too old for --user from one that is not signed in', async () => {
    const overrides = {
      runCli: fakeGh({
        work: { stdout: '', stderr: 'unknown flag: --user\n', code: 1, missing: false },
      }),
      rememberedAccount: async () => 'work',
      cliHosts: async () =>
        githubHosts('github.com', [
          { login: 'me', active: true },
          { login: 'work', active: false },
        ]),
    }

    expect(await resolveWith(overrides, { repository: 'acme/app', operation: 'write' })).toEqual({
      ok: false,
      code: 'not-authenticated',
      source: 'cli',
      account: 'work',
      message:
        'The gh CLI on this computer is too old to hand over the token of the account work for github.com. Update gh, or save a token in Settings > Connections > Source control.',
    })
  })
})
