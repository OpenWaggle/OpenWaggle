import { readlinkSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UpdateChannel } from '@shared/types/update-channel'
import { renderSystemdUnit } from '../systemd-service'
import { runStandaloneUpdateCli, type StandaloneUpdateDependencies } from '../standalone-update-cli'
import {
  checksumsFor,
  fakeReleaseServer,
  installHostVersion,
  liveServerSystem,
  makeHostTarball,
  makeTemporaryDirectory,
  removeTemporaryDirectories,
} from './standalone-update.test-support'

const SERVICE = 'openwaggle-host.service'

afterEach(removeTemporaryDirectories)

interface Scenario {
  readonly checksum?: string
  readonly stopState?: string
  /** Versions whose Session Host never answers. */
  readonly broken?: readonly string[]
  readonly service?: boolean
  readonly appImage?: boolean
  readonly extraVersions?: readonly string[]
}

/**
 * A standalone install of 1.0.0 in a temporary home, a release server offering 1.1.0, and a
 * Session Host simulated through the commands the update runs: `systemctl --user` and each
 * version's `openwaggle host start|stop` and `status --json`.
 */
async function setUp(scenario: Scenario = {}) {
  const home = await makeTemporaryDirectory('openwaggle-update-home-')
  const hostRoot = path.join(home, '.local', 'lib', 'openwaggle', 'host')
  await installHostVersion(hostRoot, '1.0.0')
  for (const version of scenario.extraVersions ?? []) {
    await fs.mkdir(path.join(hostRoot, version), { recursive: true })
  }
  const tarball = await makeHostTarball({ version: '1.1.0' })
  const server = fakeReleaseServer([
    {
      tag: 'v1.1.0',
      files: {
        [tarball.fileName]: tarball.bytes,
        'SHA256SUMS.txt': checksumsFor({ [tarball.fileName]: scenario.checksum ?? tarball.sha256 }),
      },
    },
  ])
  if (scenario.service) {
    const unitPath = path.join(home, '.config', 'systemd', 'user', SERVICE)
    await fs.mkdir(path.dirname(unitPath), { recursive: true })
    await fs.writeFile(
      unitPath,
      renderSystemdUnit({
        kind: 'standalone',
        launcherPath: path.join(hostRoot, 'current', 'bin', 'openwaggle'),
        hostRoot,
      }),
    )
  }
  if (scenario.appImage) {
    const appImage = path.join(home, '.local', 'lib', 'openwaggle', 'OpenWaggle.AppImage')
    await fs.writeFile(appImage, '', { mode: 0o755 })
  }
  const host: { running: string | null; instance: number } = { running: '1.0.0', instance: 1 }
  const start = (version: string) => {
    host.instance += 1
    host.running = scenario.broken?.includes(version) ? null : version
    return host.running !== null
  }
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const { system, calls } = await liveServerSystem({
    home,
    systemd: scenario.service === true,
    onExec: (command, args) => {
      if (command === 'systemctl') {
        if (args[1] === 'restart') {
          return start(readlinkSync(path.join(hostRoot, 'current'))) ? ok() : undefined
        }
        return ok()
      }
      const version = path.relative(hostRoot, command).split(path.sep)[0] ?? ''
      if (args.join(' ') === 'host start --json') {
        return start(version) ? ok() : { exitCode: 8, stdout: '', stderr: 'Host did not start' }
      }
      if (args.join(' ') === 'host stop --wait --json') host.running = null
      if (args.join(' ') !== 'status --json') return ok()
      const state = host.running === null ? { state: 'not-running' } : { state: 'running' }
      return ok(
        JSON.stringify({
          result: {
            version,
            host: { ...state, hostInstanceId: `host-${String(host.instance)}` },
          },
        }),
      )
    },
  })
  const output = { stdout: '', stderr: '' }
  let savedChannel: UpdateChannel = 'stable'
  const dependencies = {
    system: Effect.succeed(system),
    fetch: vi.fn(server.fetch),
    env: { releasesApiUrl: server.releasesApiUrl },
    arch: 'x64',
    assertMayUpdate: vi.fn(),
    readChannel: vi.fn(async (requested: UpdateChannel | undefined) => {
      if (requested) savedChannel = requested
      return savedChannel
    }),
    probeHostInstance: async () => (host.running ? `host-${String(host.instance)}` : null),
    stopHost: vi.fn(async (_options: { readonly ifIdle: boolean }) => {
      const state = scenario.stopState ?? 'stopped'
      if (state === 'stopped') host.running = null
      return state
    }),
    wait: async () => undefined,
    writeStdout: async (text: string) => {
      output.stdout += text
    },
    writeStderr: (text: string) => {
      output.stderr += text
    },
  } satisfies StandaloneUpdateDependencies
  const current = () => fs.readlink(path.join(hostRoot, 'current'))
  const versions = async () =>
    (await fs.readdir(hostRoot)).filter((name) => /^\d/u.test(name)).sort()
  return { hostRoot, dependencies, output, calls, host, current, versions }
}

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

  it('moves current back and restarts the previous version when the new one does not answer', async () => {
    const { dependencies, output, calls, hostRoot, host, current, versions } = await setUp({
      broken: ['1.1.0'],
    })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(await current()).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(host.running).toBe('1.0.0')
    expect(calls).toContainEqual({
      command: path.join(hostRoot, '1.0.0', 'bin', 'openwaggle'),
      args: ['host', 'start', '--json'],
    })
    expect(output.stderr).toContain('Moving back to 1.0.0')
    expect(output.stderr).toContain(
      'so OpenWaggle moved back to 1.0.0, whose Session Host is running again.',
    )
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

  it('says how to install the standalone Host when none is installed', async () => {
    const { dependencies, output, hostRoot } = await setUp()
    await fs.rm(path.join(hostRoot, 'current'))

    expect(await runStandaloneUpdateCli(['--check'], dependencies)).toBe(5)

    expect(output.stderr).toContain('bash -s -- --server')
  })
})
