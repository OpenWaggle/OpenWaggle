import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { publicSourceControlProvider } from '@shared/types/source-control'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSourceControlCliHosts } from '../cli-host-config'
import { decideSourceControlHostProvider } from '../host-provider-decision'
import { readCredentialHelperProviders } from '../live-resolution-deps'
import { parseRemoteLocation } from '../remote-location'
import { getSourceControlCliConfigDirectories } from '../source-control-environment'

/*
 * How OpenWaggle tells a TanStack Source host (#702 pull request 5): its public host, a host the
 * `src` CLI has a login for, a git credential helper `src auth setup-git` wrote, and the `@` its
 * remotes put before the owner. Each read is local; none of them contacts the host.
 */

const run = promisify(execFile)
let root: string

const NO_SIGNALS = {
  userChoices: {},
  approvedDeclarations: {},
  cliHosts: { github: [], gitlab: [], 'tanstack-source': [] },
  credentialHelpers: {},
  detectedHosts: {},
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openwaggle-src-hosts-'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

describe('telling a TanStack Source host', () => {
  it('knows source.tanstack.com without asking', () => {
    expect(publicSourceControlProvider('Source.TanStack.com')).toBe('tanstack-source')
    expect(decideSourceControlHostProvider('source.tanstack.com', 'acme', NO_SIGNALS)).toEqual({
      provider: 'tanstack-source',
      source: 'public-host',
    })
  })

  it("reads the hosts and logins of src's hosts.json, never a token", async () => {
    await mkdir(join(root, 'src'))
    await writeFile(
      join(root, 'src', 'hosts.json'),
      JSON.stringify({
        'Forge.Acme.io': {
          user: 'jdoe',
          token: 'src_secret',
          users: { jdoe: { token: 'src_secret' }, ops: { token: 'src_other' } },
        },
        'source.tanstack.com': { user: 'jdoe', token: 'src_secret', source: 'oauth' },
        'no-login.acme.io': { token: 'src_secret' },
      }),
    )

    const hosts = await readSourceControlCliHosts({ gh: [], glab: [], src: [join(root, 'src')] })

    expect(hosts['tanstack-source']).toEqual([
      {
        host: 'forge.acme.io',
        accounts: [
          { login: 'jdoe', active: true },
          { login: 'ops', active: false },
        ],
      },
      { host: 'source.tanstack.com', accounts: [{ login: 'jdoe', active: true }] },
    ])
    expect(JSON.stringify(hosts)).not.toContain('src_')
  })

  it('takes a host the src CLI has a login for, after the user and the project', () => {
    const cliHosts = {
      ...NO_SIGNALS.cliHosts,
      'tanstack-source': [{ host: 'forge.acme.io', accounts: [] }],
    }

    expect(
      decideSourceControlHostProvider('forge.acme.io', 'acme', { ...NO_SIGNALS, cliHosts }),
    ).toEqual({ provider: 'tanstack-source', source: 'cli-sign-in' })
    expect(
      decideSourceControlHostProvider('forge.acme.io', 'acme', {
        ...NO_SIGNALS,
        cliHosts,
        userChoices: { 'forge.acme.io': 'gitlab' },
      }),
    ).toEqual({ provider: 'gitlab', source: 'user-choice' })
  })

  it('looks for hosts.json where src keeps it', () => {
    vi.stubEnv('XDG_CONFIG_HOME', '')
    vi.stubEnv('APPDATA', '/Users/jdoe/AppData/Roaming')

    expect(getSourceControlCliConfigDirectories('darwin').src).toEqual([
      join(homedir(), '.config', 'src'),
    ])
    expect(getSourceControlCliConfigDirectories('win32').src).toEqual([
      join('/Users/jdoe/AppData/Roaming', 'src'),
    ])

    vi.stubEnv('XDG_CONFIG_HOME', '/xdg')
    expect(getSourceControlCliConfigDirectories('linux').src).toEqual([join('/xdg', 'src')])
  })

  it('reads the git credential helper that src auth setup-git writes', async () => {
    await run('git', ['init', '-q', root])
    await run('git', [
      '-C',
      root,
      'config',
      'credential.https://forge.acme.io.helper',
      "!'/usr/local/bin/node' '/Users/jdoe/.source/bin/src.mjs' auth git-credential",
    ])

    expect(await readCredentialHelperProviders(root)).toMatchObject({
      'forge.acme.io': 'tanstack-source',
    })
  })

  it('keeps the owner of a remote without the @ TanStack Source puts before it', () => {
    expect(parseRemoteLocation('https://source.tanstack.com/@acme/app.git')).toMatchObject({
      host: 'source.tanstack.com',
      owner: 'acme',
      repository: 'app',
    })
  })
})
