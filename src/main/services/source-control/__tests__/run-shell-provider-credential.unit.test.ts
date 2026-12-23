import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderCredentialEnvironment } from '../provider-credential-environment'
import {
  cliReply,
  fakeGh,
  githubHosts,
  memoryTokenStore,
  resolverDeps,
} from './provider-credential-test-deps'

vi.mock('../../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

const { createProviderCredentialResolver } = await import('../provider-credential')
const { createRunShellCredential } = await import('../run-shell-provider-credential')

const GITHUB_REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}

/** A Run in a checkout of `repository`, over the real resolver with a gh that holds two accounts. */
function runShell(
  options: {
    readonly repository?: SourceControlRepositoryIdentity | null
    readonly chat?: boolean
    readonly remembered?: string
  } = {},
) {
  const store = memoryTokenStore()
  const runCli = fakeGh({ jdoe_acme: cliReply('gho_acme\n'), active: cliReply('gho_active\n') })
  const { deps } = resolverDeps({
    tokens: async () => store,
    runCli,
    cliHosts: async () =>
      githubHosts('github.com', [
        { login: 'jdoe', active: true },
        { login: 'jdoe_acme', active: false },
      ]),
    rememberedAccount: async (key) =>
      key === 'github.com/acme/app' ? (options.remembered ?? 'jdoe_acme') : null,
  })
  const repository = vi.fn(async () =>
    options.repository === undefined ? GITHUB_REPOSITORY : options.repository,
  )
  const credentialFor = createRunShellCredential(
    { workingPath: '/work/app', chat: options.chat ?? false },
    { repository, resolveCredential: createProviderCredentialResolver(deps).resolve },
  )
  const command = async (shell: ProviderCredentialEnvironment = {}) =>
    Object.fromEntries(
      (await credentialFor(shell)).map((variable) => [
        variable.name,
        Redacted.value(variable.value),
      ]),
    )
  return { command, store, runCli, repository }
}

describe("a Run's shell credential", () => {
  it("gives a GitHub repository's commands the token of the account remembered for it", async () => {
    const run = runShell()

    expect(await run.command()).toEqual({ GH_TOKEN: 'gho_acme' })
    expect(run.repository).toHaveBeenCalledWith('/work/app')
  })

  // ADR 0048: a write never goes out as another account, so gh's active one is not used.
  it('gives nothing when the remembered account has no gh sign-in', async () => {
    const run = runShell({ remembered: 'jdoe_gone' })

    expect(await run.command()).toEqual({})
  })

  it('resolves every command through the cache, so a token saved mid-Run reaches the next one', async () => {
    const run = runShell()

    expect(await run.command()).toEqual({ GH_TOKEN: 'gho_acme' })
    expect(await run.command()).toEqual({ GH_TOKEN: 'gho_acme' })
    expect(run.runCli).toHaveBeenCalledOnce()

    await run.store.save('github', 'github.com', 'ghp_saved')
    expect(await run.command()).toEqual({ GH_TOKEN: 'ghp_saved' })
    expect(run.repository).toHaveBeenCalledOnce()
  })

  it.each([
    { name: 'a shell with GH_TOKEN', shell: { GH_TOKEN: 'mine' } },
    { name: 'a shell with GITHUB_TOKEN', shell: { GITHUB_TOKEN: 'mine' } },
    { name: 'a shell whose GH_HOST names another host', shell: { GH_HOST: 'acme.ghe.com' } },
    {
      name: 'an Enterprise Server repository',
      repository: { ...GITHUB_REPOSITORY, host: 'ghe.acme.io' },
    },
    {
      name: 'a GitLab repository',
      repository: { ...GITHUB_REPOSITORY, provider: 'gitlab' as const, host: 'gitlab.com' },
    },
    { name: 'a folder with no GitHub remote', repository: null },
    { name: 'a Chat', chat: true },
  ])('gives nothing, and asks gh nothing, for $name', async ({ shell, repository, chat }) => {
    const run = runShell({
      ...(repository === undefined ? {} : { repository }),
      ...(chat === undefined ? {} : { chat }),
    })

    expect(await run.command(shell)).toEqual({})
    expect(run.runCli).not.toHaveBeenCalled()
    if (chat) expect(run.repository).not.toHaveBeenCalled()
  })

  it('gives nothing when the repository cannot be read, and reads it again for the next command', async () => {
    const run = runShell()
    run.repository.mockRejectedValueOnce(new Error('git failed'))

    expect(await run.command()).toEqual({})
    expect(await run.command()).toEqual({ GH_TOKEN: 'gho_acme' })
    expect(run.repository).toHaveBeenCalledTimes(2)
  })
})
