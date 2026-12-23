import { describe, expect, it } from 'vitest'
import { smokeUpdateLock } from '../standalone-update-smoke-lock'

function input(results: readonly { readonly exitCode: number; readonly stderr?: string }[]) {
  const calls: string[] = []
  const logged: string[] = []
  const queue = [...results]
  return {
    calls,
    logged,
    step: {
      lockFile: '/host/.update.lock',
      launcher: '/host/current/bin/openwaggle',
      env: {},
      updateEnv: {},
      run: async (command: string, args: readonly string[]) => {
        calls.push([command, ...args].join(' '))
        const next = queue.shift() ?? { exitCode: 0 }
        return { exitCode: next.exitCode, stdout: '', stderr: next.stderr ?? '' }
      },
      log: (line: string) => {
        logged.push(line)
      },
    },
  }
}

describe('the update smoke lock step (ADR 0095)', () => {
  it('skips, saying why, where flock is missing, as on macOS', async () => {
    const { calls, logged, step } = input([{ exitCode: 1 }])

    expect(await smokeUpdateLock(step)).toBe('skipped')

    expect(calls).toEqual(['/bin/sh -c command -v flock'])
    expect(logged.join('')).toContain('flock (util-linux) is not installed')
  })

  it('checks the lock is free after the update, then that an update refuses a held one', async () => {
    const busy = 'Another OpenWaggle install or update is changing /host'
    const { calls, step } = input([{ exitCode: 0 }, { exitCode: 0 }, { exitCode: 6, stderr: busy }])

    expect(await smokeUpdateLock(step)).toBe('checked')

    expect(calls.slice(1)).toEqual([
      'flock -n /host/.update.lock true',
      'flock -n /host/.update.lock /host/current/bin/openwaggle update --yes',
    ])
  })

  it('fails when the update does not refuse the held lock', async () => {
    const { step } = input([{ exitCode: 0 }, { exitCode: 0 }, { exitCode: 0 }])

    await expect(smokeUpdateLock(step)).rejects.toThrow('while another process holds the lock')
  })
})
