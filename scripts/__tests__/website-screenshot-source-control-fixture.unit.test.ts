import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readSourceControlCliHosts } from '../../src/main/services/source-control/cli-host-config'
import {
  FIXTURE_GITLAB_HOST,
  FIXTURE_SOURCE_CONTROL_LOGIN,
  withSourceControlHosts,
  writeSourceControlCliShims,
} from '../website-screenshot-source-control-fixture'

const run = promisify(execFile)

/** Where the app reads each CLI's hosts under a scratch HOME with no XDG_CONFIG_HOME. */
function configDirectories(homeDir: string) {
  const config = path.join(homeDir, '.config')
  return {
    gh: [path.join(config, 'gh')],
    glab: [path.join(config, 'glab-cli')],
    src: [path.join(config, 'src')],
  }
}

// Runs on macOS and Linux: the stand-in gh, glab and src are shell scripts.
describe.skipIf(process.platform === 'win32')('the screenshot source control fixture', () => {
  let scratch = ''

  beforeEach(async () => {
    scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-shots-scm-')))
  })

  afterEach(async () => {
    await fs.rm(scratch, { recursive: true, force: true })
  })

  it('answers only the installed check, so no capture signs in or reaches a host', async () => {
    const bin = await writeSourceControlCliShims(scratch)
    for (const [cli, check] of [
      ['gh', '--version'],
      ['glab', '--version'],
      ['src', '--help'],
    ] as const) {
      await expect(run(path.join(bin, cli), [check])).resolves.toMatchObject({
        stdout: `${cli} fixture\n`,
      })
      await expect(run(path.join(bin, cli), ['auth', 'token'])).rejects.toMatchObject({ code: 1 })
    }
  })

  it('lists one signed-in host per provider while the capture runs, and none after', async () => {
    const homeDir = path.join(scratch, 'home')
    const login = [{ login: FIXTURE_SOURCE_CONTROL_LOGIN, active: true }]
    const during = await withSourceControlHosts(homeDir, () =>
      readSourceControlCliHosts(configDirectories(homeDir)),
    )
    expect(during).toEqual({
      github: [{ host: 'github.com', accounts: login }],
      gitlab: [{ host: FIXTURE_GITLAB_HOST, sshHost: null, accounts: login }],
      'tanstack-source': [{ host: 'source.tanstack.com', accounts: login }],
    })
    await expect(readSourceControlCliHosts(configDirectories(homeDir))).resolves.toEqual({
      github: [],
      gitlab: [],
      'tanstack-source': [],
    })
  })
})
