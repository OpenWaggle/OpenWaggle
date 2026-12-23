import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runStandaloneUpdateCli } from '../standalone-update-cli'
import { setUp } from './standalone-update-cli.test-support'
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
})
