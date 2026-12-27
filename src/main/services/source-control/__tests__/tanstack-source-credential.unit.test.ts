import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Redacted from 'effect/Redacted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tanstackSourceCliCommand } from '../../../adapters/source-control/tanstack-source-cli'
import { getSourceControlCliEnv } from '../../../env'
import { createProviderCredentialResolver } from '../provider-credential'
import { providerCredentialShellEnvironment } from '../provider-credential-environment'
import type { SourceControlCliHosts } from '../cli-host-config'
import { cliReply, fakeGh, memoryTokenStore, resolverDeps } from './provider-credential-test-deps'

/*
 * TanStack Source's credentials (#702 pull request 5, ADR 0098 and 0109): a token saved in
 * Settings, then SRC_TOKEN for src's default host only, then src's login for the host. src is never
 * told to switch, its token is kept and dropped on a 401 as gh's is, and a Run's shell gets none.
 */

const MINUTE = 60_000
const PUBLIC_HOST = 'source.tanstack.com'

function srcHosts(host: string) {
  const hosts: SourceControlCliHosts = {
    github: [],
    gitlab: [],
    'tanstack-source': [{ host, accounts: [{ login: 'jdoe', active: true }] }],
  }
  return hosts
}

function resolver(overrides: Parameters<typeof resolverDeps>[0] = {}) {
  const runCli = overrides.runCli ?? fakeGh({ active: cliReply('src_cli\n') })
  const { deps, clock } = resolverDeps({
    cliHosts: async () => srcHosts(PUBLIC_HOST),
    ...overrides,
    runCli,
  })
  const created = createProviderCredentialResolver(deps)
  const resolve = async (host = PUBLIC_HOST) => {
    const result = await created.resolve({
      provider: 'tanstack-source',
      host,
      operation: 'read',
      repository: 'acme/app',
    })
    if (!result.ok) return { failed: result.message }
    const { source, environmentVariable, account } = result.credential
    return { source, environmentVariable, account, token: Redacted.value(result.credential.token) }
  }
  return { resolve, runCli, clock, invalidate: created.invalidate }
}

let root: string | null = null

afterEach(async () => {
  vi.unstubAllEnvs()
  if (root !== null) await rm(root, { recursive: true, force: true })
  root = null
})

describe('the TanStack Source credential', () => {
  it('takes a saved token, then SRC_TOKEN, then the src login', async () => {
    const saved = memoryTokenStore([
      { provider: 'tanstack-source', host: PUBLIC_HOST, token: 'src_saved', savedAt: 1 },
    ])
    const environment = () => ({ SRC_TOKEN: 'src_env' })

    expect(await resolver({ tokens: async () => saved, environment }).resolve()).toMatchObject({
      source: 'settings',
      token: 'src_saved',
    })
    expect(await resolver({ environment }).resolve()).toMatchObject({
      source: 'environment',
      environmentVariable: 'SRC_TOKEN',
      token: 'src_env',
    })
    const runCli = fakeGh({ active: cliReply('src_cli\n'), jdoe: cliReply('src_jdoe\n') })
    const twoLogins: SourceControlCliHosts = {
      ...srcHosts(PUBLIC_HOST),
      'tanstack-source': [
        {
          host: PUBLIC_HOST,
          accounts: [
            { login: 'ops', active: true },
            { login: 'jdoe', active: false },
          ],
        },
      ],
    }
    const fromCli = resolver({
      runCli,
      cliHosts: async () => twoLogins,
      rememberedAccount: async () => 'jdoe',
    })
    expect(await fromCli.resolve()).toMatchObject({ source: 'cli', token: 'src_jdoe' })
    expect(runCli.mock.calls).toEqual([
      ['src', ['auth', 'token', '--hostname', PUBLIC_HOST, '--user', 'jdoe'], '/home/me'],
    ])
  })

  it("sends SRC_TOKEN only to src's default host", async () => {
    const forge = 'forge.acme.io'
    const cliHosts = async () => srcHosts(forge)

    expect(
      await resolver({ cliHosts, environment: () => ({ SRC_TOKEN: 'src_env' }) }).resolve(forge),
    ).toMatchObject({ source: 'cli', token: 'src_cli' })
    expect(
      await resolver({
        cliHosts,
        environment: () => ({ SRC_TOKEN: 'src_env', SRC_HOST: 'Forge.Acme.io' }),
      }).resolve(forge),
    ).toMatchObject({ source: 'environment', token: 'src_env' })
    expect(
      await resolver({
        runCli: fakeGh({}),
        environment: () => ({ SRC_TOKEN: 'src_env', SRC_HOST: forge }),
      }).resolve(PUBLIC_HOST),
    ).toEqual({
      failed: expect.stringContaining(`SRC_TOKEN is sent only to ${forge}`),
    })
  })

  it('keeps the src token and asks again once the host refused it', async () => {
    const { resolve, runCli, clock, invalidate } = resolver()

    await resolve()
    clock.advance(MINUTE)
    await resolve()
    expect(runCli).toHaveBeenCalledTimes(1)

    invalidate(PUBLIC_HOST, 'src_cli')
    await resolve()
    expect(runCli).toHaveBeenCalledTimes(2)
  })

  it("gives a Run's shell no TanStack Source token", () => {
    const credential = {
      provider: 'tanstack-source' as const,
      host: PUBLIC_HOST,
      source: 'cli' as const,
      account: 'jdoe',
      environmentVariable: null,
      fellBackFrom: null,
      token: Redacted.make('src_cli'),
    }

    expect(providerCredentialShellEnvironment(credential, {})).toEqual([])
  })

  it("runs src without the Host's SRC_TOKEN or SRC_HOST", () => {
    vi.stubEnv('SRC_TOKEN', 'src_env')
    vi.stubEnv('SRC_HOST', 'forge.acme.io')

    const env = getSourceControlCliEnv()

    expect(env.SRC_TOKEN).toBeUndefined()
    expect(env.SRC_HOST).toBeUndefined()
  })

  it('starts src with node from its install folder, and from PATH without one', async () => {
    root = await mkdtemp(join(tmpdir(), 'openwaggle-src-cli-'))

    expect(await tanstackSourceCliCommand(root)).toEqual({ command: 'src', args: [] })

    await writeFile(join(root, 'src.mjs'), '')
    expect(await tanstackSourceCliCommand(root)).toEqual({
      command: 'node',
      args: [join(root, 'src.mjs')],
    })
  })
})
