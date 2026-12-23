import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { SERVICE, setUp } from './standalone-update-cli.test-support'
import { removeTemporaryDirectories } from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

describe('openwaggle update moving back from a version that does not start (ADR 0095)', () => {
  it('holds interruptions from just before current moves until the new Host has answered', async () => {
    const { dependencies, hold } = await setUp({ service: true })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(0)

    expect(hold.log).toEqual(['hold at 1.0.0', 'start 1.1.0 (held)', 'release at 1.1.0'])
  })

  it('holds interruptions until a rollback has moved current back and restarted the Host', async () => {
    const { dependencies, hold } = await setUp({ broken: ['1.1.0'] })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(hold.log).toEqual([
      'hold at 1.0.0',
      'start 1.1.0 (held)',
      'start 1.0.0 (held)',
      'release at 1.0.0',
    ])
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

  it('gives up on a status that hangs once 60 seconds have passed, whatever each call waits', async () => {
    const { dependencies, output, clock, current } = await setUp({
      hanging: { version: '1.1.0', ms: 25_000 },
    })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    // 25 s per call and 0.5 s between them: the third may only take the 9 s that are left.
    expect(clock.statusTimeouts.slice(0, 3)).toEqual([60_000, 34_500, 9_000])
    expect(clock.now).toBe(60_000)
    expect(await current()).toBe('1.0.0')
    expect(output.stderr).toContain('openwaggle status exited with Command timed out after 9000ms.')
  })

  it('restarts the boot service on the previous version when restarting it on the new one fails', async () => {
    const { dependencies, output, calls, host, current, versions } = await setUp({
      service: true,
      broken: ['1.1.0'],
    })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    const restarts = calls.filter(
      (call) => call.command === 'systemctl' && call.args[1] === 'restart',
    )
    expect(restarts).toHaveLength(2)
    expect(await current()).toBe('1.0.0')
    expect(host.running).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(output.stderr).toContain(`systemctl --user restart ${SERVICE} failed`)
    expect(output.stderr).toContain('whose Session Host is running again')
  })

  it.each([
    ['as the boot service', { service: true }],
    ['on demand', {}],
  ])(
    'moves back when the new Host starts %s but never answers within 60 seconds',
    async (_case, mode) => {
      const { dependencies, output, clock, host, current, versions } = await setUp({
        ...mode,
        silent: ['1.1.0'],
      })

      expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

      expect(clock.now).toBeGreaterThanOrEqual(60_000)
      expect(await current()).toBe('1.0.0')
      expect(host.running).toBe('1.0.0')
      expect(await versions()).toEqual(['1.0.0'])
      expect(output.stderr).toContain(
        'OpenWaggle 1.1.0 did not start (the Session Host was not-running)',
      )
    },
  )

  it('still moves back, and says so, when the new Host it started will not stop', async () => {
    const { dependencies, output, calls, hostRoot, current } = await setUp({
      silent: ['1.1.0'],
      stopFails: true,
    })

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(calls).toContainEqual({
      command: path.join(hostRoot, '1.1.0', 'bin', 'openwaggle'),
      args: ['host', 'stop', '--wait', '--json'],
    })
    expect(output.stderr).toContain(
      'Could not stop the Session Host of OpenWaggle 1.1.0 (openwaggle host stop failed: Host did not exit). It may still be running.',
    )
    expect(await current()).toBe('1.0.0')
  })

  it('starts the installed version again when current cannot be moved after the Host stopped', async () => {
    const { dependencies, output, hostRoot, host, current, versions } = await setUp()
    // A folder where the marker goes makes its rename fail, as a full disk would.
    await fs.mkdir(path.join(hostRoot, '.pending-update.json'))

    expect(await runStandaloneUpdateCli(['--yes'], dependencies)).toBe(1)

    expect(dependencies.stopHost).toHaveBeenCalled()
    expect(await current()).toBe('1.0.0')
    expect(host.running).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(output.stderr).toContain('Could not switch to OpenWaggle 1.1.0')
    expect(output.stderr).toContain(
      'so OpenWaggle stays on 1.0.0, whose Session Host is running again.',
    )
  })

  it('starts the installed version again when current cannot be moved after the marker is written', async () => {
    const { dependencies, output, hostRoot, host, versions } = await setUp()
    const link = path.join(hostRoot, 'current')

    const exitCode = await runStandaloneUpdateCli(['--yes'], {
      ...dependencies,
      stopHost: async (options) => {
        const state = await dependencies.stopHost(options)
        // A folder where the link goes, with something in it, makes every rename over it fail.
        await fs.rm(link)
        await fs.mkdir(path.join(link, 'stray'), { recursive: true })
        return state
      },
    })

    expect(exitCode).toBe(1)
    expect(output.stderr).toContain('Could not switch to OpenWaggle 1.1.0')
    expect(output.stderr).toContain(
      'so OpenWaggle stays on 1.0.0, whose Session Host is running again.',
    )
    expect(host.running).toBe('1.0.0')
    expect(await versions()).toEqual(['1.0.0'])
    expect(existsSync(path.join(hostRoot, '.pending-update.json'))).toBe(false)
  })
})
