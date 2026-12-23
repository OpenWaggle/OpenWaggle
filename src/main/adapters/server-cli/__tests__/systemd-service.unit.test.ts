import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  buildServicePath,
  detectSystemdUserManager,
  disableAndRemoveSystemdService,
  enableLinger,
  installAndStartSystemdService,
  isManagedCliShim,
  readLingerState,
  renderDesktopHostServiceScript,
  renderStandaloneCliShim,
  renderSystemdUnit,
  resolvePreferredHostTarget,
  servicePointsToDesktopApp,
  SYSTEMD_SERVICE_NAME,
  systemdExecQuote,
} from '../systemd-service'
import { linuxInstallPaths } from '../linux-install-paths'
import { createFakeServerSystem } from './server-cli.test-support'

describe('systemd user service and one-Host-per-account resolution (ADR 0095)', () => {
  it('prefers the desktop AppImage over the standalone tarball when both exist', async () => {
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
      },
    })

    const target = await Effect.runPromise(resolvePreferredHostTarget(fake.system))

    expect(target).toEqual({
      kind: 'desktop-app',
      appImagePath: '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage',
      serviceScriptPath: '/home/ada/.local/lib/openwaggle/desktop-host-service.sh',
    })
  })

  it('selects the standalone tarball launcher when no desktop AppImage is present', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })

    const target = await Effect.runPromise(resolvePreferredHostTarget(fake.system))

    expect(target).toEqual({
      kind: 'standalone',
      launcherPath: '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle',
      hostRoot: '/home/ada/.local/lib/openwaggle/host',
    })
  })

  it('renders a systemd unit with escaped paths, restart-on-failure, and mixed kill mode', () => {
    const standaloneUnit = renderSystemdUnit({
      kind: 'standalone',
      launcherPath: '/home/ada smith/openwaggle/bin/openwaggle',
      hostRoot: '/home/ada smith/openwaggle',
    })
    expect(standaloneUnit).toContain(
      'ExecStart="/home/ada smith/openwaggle/bin/openwaggle" host run',
    )
    expect(standaloneUnit).toContain(
      'Environment="PATH=%h/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"',
    )
    expect(standaloneUnit).toContain('Restart=on-failure')
    expect(standaloneUnit).toContain('KillMode=mixed')
    expect(servicePointsToDesktopApp(standaloneUnit)).toBe(false)

    const customPathUnit = renderSystemdUnit(
      {
        kind: 'standalone',
        launcherPath: '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle',
        hostRoot: '/home/ada/.local/lib/openwaggle/host',
      },
      {
        servicePath: buildServicePath(
          '/home/ada',
          '/home/ada/.bun/bin:/home/ada/.local/lib/openwaggle/host/1.0.0/node/bin:relative/dir:/usr/bin:/home/ada/100% tools',
          '/home/ada/.local/lib/openwaggle/host',
        ),
      },
    )
    expect(customPathUnit).toContain(
      'Environment="PATH=/home/ada/.local/bin:/home/ada/.bun/bin:/usr/bin:/home/ada/100%% tools:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin:/bin"',
    )
    expect(customPathUnit).not.toContain('host/1.0.0/node/bin')
    expect(customPathUnit).not.toContain('relative/dir')

    const desktopUnit = renderSystemdUnit({
      kind: 'desktop-app',
      appImagePath: '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage',
      serviceScriptPath: '/home/ada/.local/lib/openwaggle/desktop-host-service.sh',
    })
    expect(desktopUnit).toContain(
      'ExecStart=/home/ada/.local/lib/openwaggle/desktop-host-service.sh',
    )
    expect(desktopUnit).not.toContain('network-online.target')
    expect(servicePointsToDesktopApp(desktopUnit)).toBe(true)
    expect(systemdExecQuote('/tmp/100% $safe')).toBe('"/tmp/100%% $$safe"')
    expect(() => systemdExecQuote('/tmp/bad\nExecStart=evil')).toThrow(/newline/u)
  })

  it('renders the desktop Host service script with ELECTRON_RUN_AS_NODE, service switch, and safe workdir', () => {
    const script = renderDesktopHostServiceScript(
      '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage',
    )
    expect(script).toContain('ELECTRON_RUN_AS_NODE=1')
    expect(script).toContain('--expose-gc')
    expect(script).toContain('host-boot.js')
    expect(script).toContain('--openwaggle-host-service')
    expect(script).toContain('XDG_RUNTIME_DIR')
    expect(script).toContain('mktemp -d')
    expect(script).not.toContain('TMPDIR:-/tmp}/session-host-appimage')
  })

  it('starts an inactive unit, skips restart when active and unchanged, and restarts when changed', async () => {
    let serviceActive = false
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
      onExec: (command, args) => {
        if (command === 'systemctl' && args[1] === 'is-active') {
          return { exitCode: serviceActive ? 0 : 3, stdout: '', stderr: '' }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    const target = {
      kind: 'standalone' as const,
      launcherPath: '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle',
      hostRoot: '/home/ada/.local/lib/openwaggle/host',
    }

    expect(await Effect.runPromise(detectSystemdUserManager(fake.system))).toBe(true)
    const { unitPath, outcome } = await Effect.runPromise(
      installAndStartSystemdService(fake.system, target),
    )

    expect(outcome).toBe('started')
    expect(unitPath).toBe(linuxInstallPaths(fake.system).systemdUnitPath)
    expect(fake.files.get(unitPath)?.content).toContain(
      'ExecStart=/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle host run',
    )
    expect(fake.execCalls.map((call) => [call.command, ...call.args])).toEqual([
      ['systemctl', '--user', 'show-environment'],
      ['systemctl', '--user', 'daemon-reload'],
      ['systemctl', '--user', 'enable', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'is-active', '--quiet', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'start', SYSTEMD_SERVICE_NAME],
    ])

    // Second run while active and unchanged leaves the running Host uninterrupted
    serviceActive = true
    fake.execCalls.length = 0
    await Effect.runPromise(installAndStartSystemdService(fake.system, target))
    expect(fake.execCalls.map((call) => [call.command, ...call.args])).toEqual([
      ['systemctl', '--user', 'enable', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'is-active', '--quiet', SYSTEMD_SERVICE_NAME],
    ])

    // A changed unit while active asks the running Host to stop first: a refusal keeps it
    // running with the reloaded unit for its next start, a stop restarts it
    fake.execCalls.length = 0
    const refused = await Effect.runPromise(
      installAndStartSystemdService(
        fake.system,
        { ...target, launcherPath: '/home/ada/.local/lib/openwaggle/host/2.0.0/bin/openwaggle' },
        { stopRunningHost: async () => false },
      ),
    )
    expect(refused.outcome).toBe('restart-deferred')
    expect(fake.files.get(unitPath)?.content).toContain('host/2.0.0/bin/openwaggle host run')
    expect(fake.execCalls.map((call) => [call.command, ...call.args])).toEqual([
      ['systemctl', '--user', 'daemon-reload'],
      ['systemctl', '--user', 'enable', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'is-active', '--quiet', SYSTEMD_SERVICE_NAME],
    ])

    fake.execCalls.length = 0
    const restarted = await Effect.runPromise(
      installAndStartSystemdService(
        fake.system,
        { ...target, launcherPath: '/home/ada/.local/lib/openwaggle/host/3.0.0/bin/openwaggle' },
        { stopRunningHost: async () => true },
      ),
    )
    expect(restarted.outcome).toBe('restarted')
    expect(fake.execCalls.map((call) => [call.command, ...call.args])).toEqual([
      ['systemctl', '--user', 'daemon-reload'],
      ['systemctl', '--user', 'enable', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'is-active', '--quiet', SYSTEMD_SERVICE_NAME],
      ['systemctl', '--user', 'restart', SYSTEMD_SERVICE_NAME],
    ])
    // A draining Host may take up to TimeoutStopSec=35 to stop, so lifecycle calls wait longer
    expect(fake.execCalls.at(-1)?.timeoutMs).toBe(45_000)
  })

  it('reports a timed-out systemctl start with its own stderr and stops with the lifecycle timeout', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.config/systemd/user/openwaggle-host.service': { content: 'old unit' },
      },
      onExec: (command, args) => {
        if (command === 'systemctl' && args[1] === 'is-active') {
          return { exitCode: 3, stdout: '', stderr: '' }
        }
        if (command === 'systemctl' && args[1] === 'start') {
          return { exitCode: 124, stdout: '', stderr: 'Command timed out after 45s.' }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    const target = {
      kind: 'standalone' as const,
      launcherPath: '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle',
      hostRoot: '/home/ada/.local/lib/openwaggle/host',
    }

    const failure = await Effect.runPromise(
      Effect.flip(installAndStartSystemdService(fake.system, target)),
    )
    expect(failure.message).toBe('systemctl --user start failed: Command timed out after 45s.')

    fake.execCalls.length = 0
    await Effect.runPromise(disableAndRemoveSystemdService(fake.system))
    const disable = fake.execCalls.find((call) => call.args[1] === 'disable')
    expect(disable?.timeoutMs).toBe(45_000)
  })

  it('reads lingering state and handles root, passwordless, interactive, and non-interactive enablement', async () => {
    const disabled = createFakeServerSystem({
      onExec: (command, args) => {
        if (command === 'loginctl' && args[0] === 'show-user') {
          return { exitCode: 0, stdout: 'no\n', stderr: '' }
        }
        return { exitCode: 1, stdout: '', stderr: 'sudo required' }
      },
      onInteractive: vi.fn(() => 0),
    })

    expect(await Effect.runPromise(readLingerState(disabled.system))).toBe('disabled')
    expect(await Effect.runPromise(enableLinger(disabled.system, { interactive: false }))).toEqual({
      status: 'needs-sudo',
    })
    expect(await Effect.runPromise(enableLinger(disabled.system, { interactive: true }))).toEqual({
      status: 'enabled',
    })
    expect(disabled.interactiveCalls).toEqual([
      { command: 'sudo', args: ['--', 'loginctl', 'enable-linger', 'ada'] },
    ])
  })

  it('disables and removes the systemd unit and recognizes managed CLI shims', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.config/systemd/user/openwaggle-host.service': { content: '[Unit]\n' },
        '/home/ada/.local/lib/openwaggle/desktop-host-service.sh': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })

    const removed = await Effect.runPromise(disableAndRemoveSystemdService(fake.system))
    expect(removed).toBe(true)
    expect(fake.files.has('/home/ada/.config/systemd/user/openwaggle-host.service')).toBe(false)
    expect(fake.files.has('/home/ada/.local/lib/openwaggle/desktop-host-service.sh')).toBe(false)
    expect(isManagedCliShim(renderStandaloneCliShim('/opt/openwaggle'))).toBe(true)
    expect(isManagedCliShim('#!/bin/sh\necho custom\n')).toBe(false)
  })
})
