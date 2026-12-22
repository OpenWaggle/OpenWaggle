import { PassThrough } from 'node:stream'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { OpenedTerminal } from '../../terminal-io/terminal-io'
import { renderStandaloneCliShim } from '../systemd-service'
import { runUninstallCli, type UninstallCliDependencies } from '../uninstall-cli'
import { createFakeServerSystem } from './server-cli.test-support'

function makeTerminal(lines: readonly string[]) {
  const input = new PassThrough()
  const output = new PassThrough()
  const queue = [...lines]
  output.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8')
    if ((text.endsWith('? ') || text.endsWith('] ')) && queue.length > 0) {
      const next = queue.shift()
      if (next !== undefined) setImmediate(() => input.write(`${next}\n`))
    }
  })
  const terminal: OpenedTerminal = {
    input,
    output,
    close: () => {
      input.destroy()
      output.destroy()
    },
  }
  return terminal
}

function makeDeps(
  system: ReturnType<typeof createFakeServerSystem>['system'],
  overrides: Partial<UninstallCliDependencies> = {},
) {
  let stdout = ''
  let stderr = ''
  const stopHost = vi.fn(async () => 'stopped')
  const installStandaloneTarball = vi.fn(async () => true)
  const deps: UninstallCliDependencies = {
    system: Effect.succeed(system),
    stopHost,
    installStandaloneTarball,
    openTerminal: () => null,
    writeStdout: async (text) => {
      stdout += text
    },
    writeStderr: (text) => {
      stderr += text
    },
    ...overrides,
  }
  return { deps, stopHost, installStandaloneTarball, stdout: () => stdout, stderr: () => stderr }
}

describe('openwaggle uninstall CLI (ADR 0095)', () => {
  it('removes the standalone Host, its systemd service, and managed shim while keeping data and lingering', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: standalone\n',
        },
        '/home/ada/.local/bin/openwaggle': {
          content: renderStandaloneCliShim(
            '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle',
          ),
          executable: true,
        },
        '/home/ada/.config/openwaggle/settings.json': { content: '{}' },
      },
    })
    const { deps, stopHost, stdout } = makeDeps(fake.system)

    expect(await runUninstallCli(['--yes', '--json'], deps)).toBe(0)
    expect(stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle')).toBe(false)
    expect(fake.files.has('/home/ada/.config/systemd/user/openwaggle-host.service')).toBe(false)
    expect(fake.files.has('/home/ada/.local/bin/openwaggle')).toBe(false)
    expect(fake.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(true)
    expect(JSON.parse(stdout())).toMatchObject({
      command: 'uninstall',
      result: {
        target: 'standalone',
        serviceAction: 'disabled-and-removed',
        lingerLeftUnchanged: true,
        dataPurged: false,
      },
    })
  })

  it('never removes an unrelated user binary at ~/.local/bin/openwaggle', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.local/bin/openwaggle': {
          content: '#!/bin/sh\necho custom-tool\n',
          executable: true,
        },
      },
    })
    const { deps } = makeDeps(fake.system)

    expect(await runUninstallCli(['--yes'], deps)).toBe(0)
    expect(fake.files.has('/home/ada/.local/bin/openwaggle')).toBe(true)
  })

  it('switches the boot service back to an existing standalone tarball when removing the desktop app', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: desktop-app\n',
        },
      },
    })
    const { deps, stdout } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes', '--json'], deps)).toBe(0)
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage')).toBe(false)
    expect(
      fake.files.get('/home/ada/.config/systemd/user/openwaggle-host.service')?.content,
    ).toContain('# Host source: standalone')
    expect(JSON.parse(stdout())).toMatchObject({
      result: {
        target: 'desktop-app',
        serviceAction: 'switched-to-standalone',
      },
    })
  })

  it('offers to install the standalone tarball when removing the desktop app with an active boot service', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: desktop-app\n',
        },
      },
    })
    const { deps, installStandaloneTarball, stdout } = makeDeps(fake.system, {
      openTerminal: () => makeTerminal(['y', 'i']),
    })

    expect(await runUninstallCli(['--desktop'], deps)).toBe(0)
    expect(installStandaloneTarball).toHaveBeenCalledTimes(1)
    expect(stdout()).toContain('Installed the standalone Session Host')
  })

  it('turns off the boot service and says so when removing the desktop app non-interactively', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: desktop-app\n',
        },
      },
    })
    const { deps, stdout } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes'], deps)).toBe(0)
    expect(fake.files.has('/home/ada/.config/systemd/user/openwaggle-host.service')).toBe(false)
    expect(stdout()).toContain('Turned off openwaggle-host.service')
  })

  it('cancels cleanly when the Host does not confirm a stop', async () => {
    for (const stopHost of [
      async () => 'cancelled',
      async () => 'timed-out',
      async () => 'replaced',
      async () => {
        throw new Error('socket unreachable')
      },
    ]) {
      const fake = createFakeServerSystem({
        files: {
          '/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle': {
            content: '#!/bin/sh\n',
            executable: true,
          },
        },
      })
      const { deps } = makeDeps(fake.system, { stopHost })

      expect(await runUninstallCli(['--yes'], deps)).toBe(6)
      expect(fake.files.has('/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle')).toBe(true)
    }
  })

  it('asks a separate confirmation naming userDataDir for --purge-data and cancels when declined', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.config/openwaggle/settings.json': { content: '{}' },
      },
    })
    const { deps, stdout } = makeDeps(fake.system, {
      openTerminal: () => makeTerminal(['y', 'n']),
    })

    expect(await runUninstallCli(['--purge-data'], deps)).toBe(6)
    expect(stdout()).toContain('no app data was removed')
    expect(fake.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(true)
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/host/1.0.0/bin/openwaggle')).toBe(true)
  })

  it('preserves an unmanaged CLI shim and still rewrites the systemd unit when systemctl is unavailable', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.local/bin/openwaggle': {
          content: '#!/bin/sh\necho custom-binary\n',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: desktop-app\n',
        },
      },
    })
    const { deps } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes'], deps)).toBe(0)
    expect(fake.files.get('/home/ada/.local/bin/openwaggle')?.content).toContain('custom-binary')
    expect(
      fake.files.get('/home/ada/.config/systemd/user/openwaggle-host.service')?.content,
    ).toContain('# Host source: standalone')
  })

  it('logs a failed standalone service restart and still finishes removing the desktop app', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        '/home/ada/.config/systemd/user/openwaggle-host.service': {
          content: '# Managed by OpenWaggle.\n# Host source: desktop-app\n',
        },
      },
      onExec: (command, args) =>
        command === 'systemctl' && (args[1] === 'start' || args[1] === 'is-active')
          ? { exitCode: 3, stdout: '', stderr: 'unit failed to start' }
          : { exitCode: 0, stdout: '', stderr: '' },
    })
    const { deps, stdout } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes'], deps)).toBe(0)
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage')).toBe(false)
    expect(stdout()).toContain(
      'Could not restart openwaggle-host.service for the standalone Host (systemctl --user start failed: unit failed to start)',
    )
  })
})
