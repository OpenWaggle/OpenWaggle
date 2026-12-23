import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { scriptEnv } from '../support/env'
import { execFailure } from '../test-support/exec-failure'
import { runInstallerBlock } from '../test-support/installer-blocks'

const execFileAsync = promisify(execFile)

/** Replaces curl so a block prints the arguments of each request instead of sending it. */
const PRINT_CURL = 'curl() { printf "curl %s\\n" "$*"; }'

describe('quick installer --server guards (ADR 0095)', () => {
  const cleanups: (() => Promise<void>)[] = []

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.()
  })

  it('pins release metadata requests to HTTPS in a --server install', async () => {
    const server = await runInstallerBlock(
      ['RELEASE RESOLUTION'],
      `${PRINT_CURL}
       SERVER_INSTALL=1
       fetch_release_pages "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases"
       curl_release_metadata "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases/tags/v1.0.0"
       curl_release_metadata "http://127.0.0.1:9999/release"`,
    )
    const requests = server.stdout.trim().split('\n')
    expect(requests).toHaveLength(3)
    expect(requests[0]).toContain(
      '--proto =https --proto-redir =https -fsSL https://api.github.com/',
    )
    expect(requests[0]).toContain('releases?per_page=100&page=1')
    expect(requests[1]).toContain(
      '--proto =https --proto-redir =https -fsSL https://api.github.com/',
    )
    // A loopback test API override stays plain HTTP
    expect(requests[2]).not.toContain('--proto')

    const desktop = await runInstallerBlock(
      ['RELEASE RESOLUTION'],
      `${PRINT_CURL}
       SERVER_INSTALL=""
       curl_release_metadata "https://api.github.com/repos/OpenWaggle/OpenWaggle/releases/tags/v1.0.0"`,
    )
    expect(desktop.stdout).not.toContain('--proto')
  })

  it('runs setup only in a desktop app whose version has it', async () => {
    const result = await runInstallerBlock(
      ['RELEASE RESOLUTION', 'SERVER INSTALL'],
      'for version in "$@"; do if installed_cli_has_setup "$version"; then echo "yes $version"; else echo "no $version"; fi; done',
      ['1.0.0-beta.58', '1.0.0', '1.0.0-beta.57', '0.9.0', 'unknown', ''],
    )
    expect(result.stdout.trim().split('\n')).toEqual([
      'yes 1.0.0-beta.58',
      'yes 1.0.0',
      'no 1.0.0-beta.57',
      'no 0.9.0',
      'no unknown',
      'no',
    ])
  })

  it('warns about --server options passed without --server instead of ignoring them silently', async () => {
    const dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-server-only-')),
    )
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }))
    await fs.writeFile(
      path.join(dir, 'uname'),
      '#!/bin/sh\n[ "$1" = "-s" ] && echo Linux || echo x86_64\n',
      { mode: 0o755 },
    )
    // The desktop install stops at its first request, to a closed loopback port
    const desktop = await execFileAsync(
      'bash',
      ['scripts/install.sh', '--yes', '--no-launch', '--skip-providers', '--allow-root'],
      {
        env: {
          ...scriptEnv(),
          PATH: `${dir}:${scriptEnv().PATH ?? ''}`,
          HOME: dir,
          TMPDIR: dir,
          OPENWAGGLE_RELEASE_API_URL: 'http://127.0.0.1:1/release',
        },
      },
    ).catch(execFailure)
    expect('code' in desktop ? desktop.code : 0).toBe(1)
    for (const option of ['--yes', '--skip-providers', '--allow-root']) {
      expect(desktop.stderr).toContain(`${option} only applies with --server`)
    }
    expect(desktop.stderr).not.toContain('--no-launch only applies')

    const server = await runInstallerBlock(
      ['SERVER INSTALL'],
      'warn_server_only_options 1 --yes --no-service',
    )
    expect(server.stderr).toBe('')
  })
})
