import { describe, expect, it } from 'vitest'
import { runSetupCli, type SetupCliDependencies } from '../setup-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeSetupDeps } from './setup-cli.test-support'

describe('openwaggle setup and the boot service it starts (ADR 0095)', () => {
  it('stops a running Host as an update does before restarting a changed unit, and keeps a busy one running', async () => {
    const unitPath = '/home/ada/.config/systemd/user/openwaggle-host.service'
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
        [unitPath]: { content: 'unit written with another PATH' },
      },
      onExec: (command) => {
        if (command === 'loginctl') return { exitCode: 0, stdout: 'yes\n', stderr: '' }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    const restarts = () =>
      fake.execCalls.filter((call) => call.command === 'systemctl' && call.args[1] === 'restart')

    const busy = makeSetupDeps({ system: fake.system, stopState: 'cancelled' })
    expect(await runSetupCli(['--yes'], busy.deps)).toBe(0)
    expect(busy.deps.stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(restarts()).toEqual([])
    expect(fake.files.get(unitPath)?.content).toContain('ExecStart=')
    expect(busy.stdout()).toContain(
      'Did not restart the Session Host because agent runs are still working',
    )
    expect(busy.stdout()).toContain('systemctl --user restart openwaggle-host.service')

    fake.files.set(unitPath, { content: 'unit written with another PATH', executable: false })
    const busyJson = makeSetupDeps({ system: fake.system, stopState: 'cancelled' })
    expect(await runSetupCli(['--json'], busyJson.deps)).toBe(0)
    expect(JSON.parse(busyJson.stdout())).toMatchObject({
      result: { service: 'installed', serviceRestart: 'deferred' },
    })
    expect(restarts()).toEqual([])

    fake.files.set(unitPath, { content: 'unit written with another PATH', executable: false })
    const idle = makeSetupDeps({ system: fake.system, stopState: 'stopped' })
    expect(await runSetupCli(['--json'], idle.deps)).toBe(0)
    expect(idle.deps.stopHost).toHaveBeenCalledWith({ ifIdle: true })
    expect(restarts()).toHaveLength(1)
    expect(JSON.parse(idle.stdout()).result).not.toHaveProperty('serviceRestart')
  })

  it('exits 1 when the boot service fails, even though a Host started on demand answers', async () => {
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
          return { exitCode: 3, stdout: '', stderr: '' }
        }
        if (command === 'systemctl' && args[1] === 'start') {
          return { exitCode: 1, stdout: '', stderr: 'unit failed' }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    const { deps, stdout } = makeSetupDeps({ system: fake.system })

    expect(await runSetupCli(['--json'], deps)).toBe(1)
    expect(JSON.parse(stdout())).toMatchObject({
      result: { service: 'failed', host: { state: 'running' } },
    })

    // Without systemd, setup still finishes: the Host runs in the foreground instead
    const noSystemd = createFakeServerSystem({
      files: {
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    expect(await runSetupCli(['--yes'], makeSetupDeps({ system: noSystemd.system }).deps)).toBe(0)
  })

  it('waits up to 60 seconds for the boot service Host to answer', async () => {
    const fake = createFakeServerSystem({
      files: {
        '/run/systemd/system': { content: '' },
        '/home/ada/.local/lib/openwaggle/host/current/bin/openwaggle': {
          content: '#!/bin/sh\n',
          executable: true,
        },
      },
    })
    const { deps } = makeSetupDeps({ system: fake.system, hostRunning: false })
    let waitedMs = 0
    const counted: SetupCliDependencies = {
      ...deps,
      wait: async (ms) => {
        waitedMs += ms
      },
    }

    expect(await runSetupCli(['--yes', '--skip-providers'], counted)).toBe(8)
    expect(waitedMs).toBe(60_000)
  })
})
