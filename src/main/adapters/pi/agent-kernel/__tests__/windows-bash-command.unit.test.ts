import { describe, expect, it, vi } from 'vitest'
import {
  BASH_COMMAND_ENV,
  BASH_COMMAND_FROM_ENV,
  createWindowsBashCommandHook,
} from '../windows-bash-command'

vi.mock('@earendil-works/pi-coding-agent', () => ({ getShellConfig: vi.fn() }))

const COMMAND = String.raw`printf '%s\n' 'a\\b'`
const context = { command: COMMAND, cwd: 'C:\\work', env: { Path: 'C:\\Git\\bin' } }

describe('createWindowsBashCommandHook (#583)', () => {
  it('hands Git Bash the command in a variable, not on its command line', () => {
    const hook = createWindowsBashCommandHook('win32', () => 'argv')

    expect(hook(context)).toEqual({
      command: BASH_COMMAND_FROM_ENV,
      cwd: 'C:\\work',
      env: { Path: 'C:\\Git\\bin', [BASH_COMMAND_ENV]: COMMAND },
    })
    expect(context.command).toBe(COMMAND)
  })

  const untouched: readonly {
    readonly name: string
    readonly platform: NodeJS.Platform
    readonly transport: () => 'argv' | 'stdin'
  }[] = [
    { name: 'off Windows', platform: 'linux', transport: () => 'argv' },
    {
      name: 'for the WSL launcher, which reads stdin',
      platform: 'win32',
      transport: () => 'stdin',
    },
    {
      name: 'when Pi finds no bash, so Pi reports it',
      platform: 'win32',
      transport: () => {
        throw new Error('No bash shell found.')
      },
    },
  ]
  it.each(untouched)('leaves the command alone $name', ({ platform, transport }) => {
    expect(createWindowsBashCommandHook(platform, transport)(context)).toBe(context)
  })

  it('asks Pi for the shell once per Run', () => {
    const transport = vi.fn(() => 'argv' as const)
    const hook = createWindowsBashCommandHook('win32', transport)

    hook(context)
    hook({ ...context, command: 'ls' })

    expect(transport).toHaveBeenCalledTimes(1)
  })
})
