import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderSystemdUnit } from '../systemd-service'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { SERVICE, setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

describe('openwaggle update in the standalone build (ADR 0095)', () => {
  it('installs beside the current version, restarts the boot service and prunes older ones', async () => {
    const { dependencies, output, calls, host, current, versions } = await setUp({
      service: true,
      extraVersions: ['0.9.0'],
    })

    expect(await runStandaloneUpdateCli([], dependencies)).toBe(0)

    expect(dependencies.stopHost).toHaveBeenCalledWith({ ifIdle: false })
    expect(calls).toContainEqual({ command: 'systemctl', args: ['--user', 'restart', SERVICE] })
    expect(await current()).toBe('1.1.0')
    expect(host.running).toBe('1.1.0')
    expect(await versions()).toEqual(['1.0.0', '1.1.0'])
    expect(output.stdout).toContain(
      'Verified openwaggle-host-1.1.0-linux-x64.tar.gz: sha256-checksum.',
    )
    expect(output.stdout).toContain('Updated OpenWaggle 1.0.0 to 1.1.0.')
  })

  it('removes what interrupted installs and updates left in the Host root, and nothing else', async () => {
    const { dependencies, hostRoot } = await setUp()
    const leftovers = [
      '.update-a1b2',
      '.extract.XyZ123',
      '.current.5e6f',
      '.pending-update.json.9a',
    ]
    for (const name of leftovers) await fs.mkdir(path.join(hostRoot, name))
    await fs.mkdir(path.join(hostRoot, 'notes'))

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(0)
    expect(await fs.readdir(hostRoot)).toEqual(expect.arrayContaining(leftovers))

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    // The lock file stays: only a kernel lock on it means anything.
    expect((await fs.readdir(hostRoot)).sort()).toEqual([
      '.update.lock',
      '1.0.0',
      '1.1.0',
      'current',
      'notes',
    ])
  })

  it('stops only an idle Host with --json, starts the new one on demand, and prints one result', async () => {
    const { dependencies, output, calls, hostRoot } = await setUp()

    expect(await runStandaloneUpdateCli(['--json'], dependencies)).toBe(0)

    expect(dependencies.stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(calls).toContainEqual({
      command: path.join(hostRoot, '1.1.0', 'bin', 'openwaggle'),
      args: ['host', 'start', '--json'],
    })
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'update',
      result: {
        savedChannel: 'stable',
        channel: 'stable',
        status: 'updated',
        version: '1.1.0',
        previousVersion: '1.0.0',
        host: 'on-demand',
      },
    })
  })

  it('leaves current alone and exits 6 when agent runs keep the Host busy', async () => {
    const { dependencies, output, calls, current, versions } = await setUp({
      service: true,
      stopState: 'cancelled',
    })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(6)

    expect(dependencies.stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(await current()).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(calls.some((call) => call.args.includes('restart'))).toBe(false)
    expect(output.stderr).toContain('agent runs are still working')
  })

  it('installs nothing and never stops the Host when the checksum does not match', async () => {
    const { dependencies, output, current, versions } = await setUp({ checksum: 'f'.repeat(64) })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(output.stderr).toContain('Checksum mismatch')
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
  })

  it.each([
    ['times out', new DOMException('The operation timed out.', 'TimeoutError'), 7],
    ['cannot reach the server', new TypeError('fetch failed'), 1],
  ])('exits %#: installs nothing when the download %s', async (_case, failure, exitCode) => {
    const { dependencies, output, current, versions } = await setUp()
    const served = dependencies.fetch
    const failing = {
      ...dependencies,
      fetch: vi.fn(async (url: string, init: RequestInit) =>
        url.endsWith('.tar.gz') ? Promise.reject(failure) : served(url, init),
      ),
    }

    expect(await runStandaloneUpdateCli(['--yes'], failing)).toBe(exitCode)

    expect(output.stderr).toContain('openwaggle-host-1.1.0-linux-x64.tar.gz')
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
  })

  it.each([
    ['the desktop app is installed', { appImage: true }],
    ['the boot service runs the desktop app', { service: true }],
  ])('updates nothing and points to the desktop app when %s', async (_case, scenario) => {
    const { dependencies, output, current, hostRoot } = await setUp(scenario)
    if ('service' in scenario) {
      const unitPath = path.join(hostRoot, '../../../../.config/systemd/user', SERVICE)
      await fs.writeFile(
        unitPath,
        renderSystemdUnit({
          kind: 'desktop-app',
          appImagePath: '/opt/OpenWaggle.AppImage',
          serviceScriptPath: '/opt/desktop-host-service.sh',
        }),
      )
    }

    expect(await runStandaloneUpdateCli([], dependencies)).toBe(6)

    expect(output.stderr).toContain('Update the desktop app instead')
    expect(dependencies.fetch).not.toHaveBeenCalled()
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
  })

  it('checks a requested channel without saving it or installing', async () => {
    const { dependencies, output, current } = await setUp()

    expect(await runStandaloneUpdateCli(['--check', '--channel', 'beta'], dependencies)).toBe(0)

    expect(output.stdout).toBe(
      'OpenWaggle 1.1.0 is available on the beta channel. The saved update channel was not changed.\n',
    )
    expect(dependencies.readChannel).not.toHaveBeenCalled()
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
  })

  it.each([
    [['--version', '1.0.0'], 0, 'OpenWaggle 1.0.0 is already installed.\n'],
    [['--version', '0.9.0'], 2, 'Downgrades are unsupported'],
    [['--channel', 'beta', '--version', '1.1.0'], 2, 'cannot be used together'],
    [['--channel', 'nightly'], 2, 'Unsupported update channel'],
  ])('answers %j with exit %i', async (args, exitCode, text) => {
    const { dependencies, output } = await setUp()

    expect(await runStandaloneUpdateCli(args, dependencies)).toBe(exitCode)

    expect(`${output.stdout}${output.stderr}`).toContain(text)
    expect(dependencies.stopHost).not.toHaveBeenCalled()
  })

  it('refuses a --version whose release answers with another version, and installs nothing', async () => {
    const { dependencies, output, current, versions } = await setUp()
    const served = `${dependencies.env.releasesApiUrl}/tags/v1.1.0`
    const overridden = { ...dependencies, env: { ...dependencies.env, releaseApiUrl: served } }

    expect(await runStandaloneUpdateCli(['--version', '1.2.0'], overridden)).toBe(1)

    expect(output.stderr).toContain('answered with OpenWaggle 1.1.0, not the requested 1.2.0')
    expect(dependencies.stopHost).not.toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
  })

  it.each([['--check'], ['--yes']])(
    'refuses %s on the channel when the installed version is not a release version',
    async (flag) => {
      const { dependencies, output, hostRoot, current } = await setUp()
      const metadata = path.join(hostRoot, '1.0.0', 'app', 'standalone.json')
      const installed: unknown = JSON.parse(await fs.readFile(metadata, 'utf8'))
      await fs.writeFile(
        metadata,
        JSON.stringify({ ...Object(installed), version: 'custom-build' }),
      )

      expect(await runStandaloneUpdateCli([flag], dependencies)).toBe(2)

      expect(output.stderr).toContain(
        'OpenWaggle cannot compare v1.1.0 with the installed version custom-build',
      )
      expect(dependencies.stopHost).not.toHaveBeenCalled()
      expect(await current()).toBe('1.0.0')
    },
  )

  it('says how to install the standalone Host when none is installed', async () => {
    const { dependencies, output, hostRoot } = await setUp()
    await fs.rm(path.join(hostRoot, 'current'))

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(5)

    expect(output.stderr).toContain('bash -s -- --server')
  })
})
