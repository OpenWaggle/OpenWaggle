import { describe, expect, it } from 'vitest'
import { renderStandaloneCliShim } from '../systemd-service'
import { runUninstallCli } from '../uninstall-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeDeps, makeTerminal } from './uninstall-cli.test-support'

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

  it('removes the extraction a killed AppImage Host left, after the Host stops', async () => {
    const leftovers = [
      '/home/ada/.local/state/openwaggle/session-host-appimage/service.4242/squashfs-root/OpenWaggle',
      '/home/ada/.config/openwaggle/session-host-appimage/run.4343/squashfs-root/OpenWaggle',
    ]
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage': {
          content: 'appimage',
          executable: true,
        },
        '/home/ada/.config/openwaggle/settings.json': { content: '{}' },
        ...Object.fromEntries(leftovers.map((file) => [file, { content: 'elf' }])),
      },
    })
    let removedWhenStopped: readonly string[] = []
    const { deps } = makeDeps(fake.system, {
      stopHost: async () => {
        removedWhenStopped = [...fake.removed]
        return 'stopped'
      },
    })

    expect(await runUninstallCli(['--desktop', '--yes'], deps)).toBe(0)

    expect(removedWhenStopped).toEqual([])
    for (const file of leftovers) expect(fake.files.has(file)).toBe(false)
    expect(fake.removed).toContain('/home/ada/.local/state/openwaggle/session-host-appimage')
    expect(fake.files.has('/home/ada/.config/openwaggle/settings.json')).toBe(true)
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
