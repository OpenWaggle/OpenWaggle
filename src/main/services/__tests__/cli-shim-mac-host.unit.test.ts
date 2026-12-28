import { execFile } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSafeChildEnv } from '../../env'
import { MANAGED_CLI_SHIM_MARKER, macCliBootPath, managedCliShimContent } from '../cli-shim-content'
import { createCliShimService, ensureCliShimInstalled } from '../cli-shim-service'

const itPosix = process.platform === 'win32' ? it.skip : it
const execFileAsync = promisify(execFile)
const APP_EXECUTABLE = '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle'

/**
 * On macOS the managed shim runs `openwaggle host …` and `status` as Node from the app's binary, so it works in
 * a shell of an ended login, where Electron aborts before any JavaScript runs (ADR 0110).
 */
describe('macOS CLI shim for openwaggle host', () => {
  let homeDirectory: string

  beforeEach(async () => {
    homeDirectory = await mkdtemp(path.join(os.tmpdir(), 'openwaggle-cli-shim-mac-'))
  })

  afterEach(async () => {
    await rm(homeDirectory, { recursive: true, force: true })
  })

  it.each([
    [
      'a packaged app',
      { executablePath: APP_EXECUTABLE },
      '/Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main/cli-boot.js',
    ],
    [
      'a development build',
      { executablePath: '/repo/node_modules/electron/dist/Electron', appPath: '/repo' },
      '/repo/out/main/cli-boot.js',
    ],
    ['an executable outside an app bundle', { executablePath: '/opt/OpenWaggle' }, undefined],
  ])('finds the command entry of %s', (_label, input, expected) => {
    expect(macCliBootPath(input)).toBe(expected)
  })

  it('runs status and host commands, but not host run, as Node with the command entry', () => {
    expect(
      managedCliShimContent({
        platform: 'darwin',
        homeDirectory: '/home',
        executablePath: APP_EXECUTABLE,
      }),
    ).toBe(`#!/bin/sh
${MANAGED_CLI_SHIM_MARKER}
if [ "$1" = status ] || { [ "$1" = host ] && [ "$2" != run ]; }; then
  exec env ELECTRON_RUN_AS_NODE=1 '${APP_EXECUTABLE}' '/Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main/cli-boot.js' "$@"
fi
exec '${APP_EXECUTABLE}' "$@"
`)
  })

  it('writes no host line for an executable outside an app bundle', () => {
    expect(
      managedCliShimContent({
        platform: 'darwin',
        homeDirectory: '/home',
        executablePath: '/opt/ow',
      }),
    ).toBe(`#!/bin/sh\n${MANAGED_CLI_SHIM_MARKER}\nexec '/opt/ow' "$@"\n`)
  })

  itPosix('routes each command to the right runtime', async () => {
    const executablePath = path.join(homeDirectory, 'fake-app')
    await writeFile(
      executablePath,
      '#!/bin/sh\nprintf "node=%s args=%s\\n" "${ELECTRON_RUN_AS_NODE:-no}" "$*"\n',
    )
    await chmod(executablePath, 0o700)
    const shim = path.join(homeDirectory, 'openwaggle')
    await writeFile(
      shim,
      managedCliShimContent({
        platform: 'darwin',
        homeDirectory,
        executablePath,
        appPath: '/repo',
      }),
    )
    await chmod(shim, 0o700)
    const run = async (...args: string[]) =>
      (await execFileAsync(shim, args, { env: getSafeChildEnv() })).stdout.trim()

    await expect(run('host', 'status', '--json')).resolves.toBe(
      'node=1 args=/repo/out/main/cli-boot.js host status --json',
    )
    await expect(run('host', 'restart')).resolves.toBe(
      'node=1 args=/repo/out/main/cli-boot.js host restart',
    )
    await expect(run('host', 'run')).resolves.toBe('node=no args=/repo host run')
    await expect(run('status', '--json')).resolves.toBe(
      'node=1 args=/repo/out/main/cli-boot.js status --json',
    )
    await expect(run('sessions', 'list')).resolves.toBe('node=no args=/repo sessions list')
    await expect(run()).resolves.toBe('node=no args=/repo')
  })

  itPosix('refreshes a shim an older version wrote, which runs host on Electron', async () => {
    const commandPath = path.join(homeDirectory, '.local', 'bin', 'openwaggle')
    await mkdir(path.dirname(commandPath), { recursive: true })
    await writeFile(
      commandPath,
      `#!/bin/sh\n${MANAGED_CLI_SHIM_MARKER}\nexec '${APP_EXECUTABLE}' "$@"\n`,
    )
    const cli = createCliShimService({
      platform: 'darwin',
      homeDirectory,
      executablePath: APP_EXECUTABLE,
      environmentPath: path.dirname(commandPath),
    })

    await expect(cli.status()).resolves.toMatchObject({ state: 'outdated' })
    await expect(ensureCliShimInstalled(cli)).resolves.toMatchObject({
      ok: true,
      status: { state: 'installed' },
    })
    await expect(readFile(commandPath, 'utf8')).resolves.toContain('ELECTRON_RUN_AS_NODE=1')
  })
})
