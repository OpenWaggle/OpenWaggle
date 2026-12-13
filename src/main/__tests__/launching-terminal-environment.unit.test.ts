import { delimiter } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getInteractiveTerminalEnv } from '../env'
import { withoutLaunchingTerminalSession } from '../launching-terminal-environment'

// A Session Host the `openwaggle` CLI started inherits the terminal it ran in (ADR 0079).
describe('the terminal session that started the Session Host', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('does not reach app terminals: no tmux, no emulator window, no activated environment', () => {
    vi.stubEnv('TMUX', '/tmp/tmux-501/default,123,0')
    vi.stubEnv('TMUX_PANE', '%3')
    vi.stubEnv('ITERM_SESSION_ID', 'w0t0p0')
    vi.stubEnv('VIRTUAL_ENV', '/work/app/.venv')
    vi.stubEnv('SHLVL', '3')
    vi.stubEnv('PATH', ['/work/app/.venv/bin', '/usr/bin', '/bin'].join(delimiter))
    vi.stubEnv('SSH_AUTH_SOCK', '/tmp/agent.sock')

    const terminalEnv = getInteractiveTerminalEnv('1.0.0')

    for (const name of ['TMUX', 'TMUX_PANE', 'ITERM_SESSION_ID', 'VIRTUAL_ENV', 'SHLVL']) {
      expect(terminalEnv).not.toHaveProperty(name)
    }
    expect(terminalEnv.PATH?.split(delimiter)).not.toContain('/work/app/.venv/bin')
    expect(terminalEnv.PATH?.split(delimiter)).toContain('/usr/bin')
    expect(terminalEnv).toHaveProperty('SSH_AUTH_SOCK', '/tmp/agent.sock')
  })

  it('removes a Conda environment from PATH, and a Windows virtual environment', () => {
    expect(
      withoutLaunchingTerminalSession(
        {
          CONDA_PREFIX: '/opt/conda/envs/ml',
          PATH: ['/opt/conda/envs/ml/bin', '/usr/bin'].join(delimiter),
        },
        'linux',
      ),
    ).toEqual({ PATH: '/usr/bin' })
    expect(
      withoutLaunchingTerminalSession(
        { VIRTUAL_ENV: 'C:\\venv', Path: 'C:\\venv\\Scripts;C:\\Windows' },
        'win32',
      ),
    ).toEqual({ Path: 'C:\\Windows' })
  })
})
