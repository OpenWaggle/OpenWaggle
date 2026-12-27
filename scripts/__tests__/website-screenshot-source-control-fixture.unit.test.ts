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
  putShimsFirstInLoginShells,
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

  it("keeps the stand-ins first in a login shell, before a real CLI on the shell's PATH", async () => {
    const homeDir = path.join(scratch, "it's home")
    const bin = await writeSourceControlCliShims(path.join(scratch, "it's root"))
    await putShimsFirstInLoginShells(homeDir, bin)
    // A real gh ahead of everything, as a system profile's /usr/local/bin can be, and no stand-in
    // on the PATH the shell starts with: only the login files can put it first.
    const real = path.join(scratch, 'real-bin')
    await fs.mkdir(real)
    await fs.writeFile(path.join(real, 'gh'), '#!/bin/sh\necho real\n', { mode: 0o755 })
    const shells = ['/bin/zsh', '/bin/bash']
    const present = await Promise.all(
      shells.map((shell) =>
        fs.access(shell).then(
          () => shell,
          () => null,
        ),
      ),
    )
    const found = present.filter((shell) => shell !== null)
    expect(found.length).toBeGreaterThan(0)
    for (const shell of found) {
      const { stdout } = await run(shell, ['-ilc', 'command -v gh'], {
        env: { HOME: homeDir, PATH: `${real}:/usr/bin:/bin` },
      })
      expect(stdout.trim().split('\n').at(-1), shell).toBe(path.join(bin, 'gh'))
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
