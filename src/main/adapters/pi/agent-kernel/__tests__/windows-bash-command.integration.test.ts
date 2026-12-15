import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { getShellConfig } from '@earendil-works/pi-coding-agent'
import { describe, expect, it } from 'vitest'
import { getSafeChildEnv } from '../../../../env'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { BASH_COMMAND_ENV, BASH_COMMAND_FROM_ENV } from '../windows-bash-command'

/*
 * What the agent's command does when it reaches the bash Pi finds (Git Bash on Windows) through
 * the variable, compared with the same lines run from a script file, which Bash reads unchanged.
 * On Windows `bash -c <command>` lost every second backslash to the MSYS command-line parser
 * (#583); everywhere, `eval` must run the command as `-c` would.
 */
const shell = getShellConfig()

function runFromVariable(command: string) {
  return spawnSync(shell.shell, [...shell.args, BASH_COMMAND_FROM_ENV], {
    encoding: 'utf8',
    env: { ...getSafeChildEnv(), [BASH_COMMAND_ENV]: command },
    windowsHide: true,
  })
}

// Runs wherever Pi finds a bash it hands commands through argv: everywhere but the legacy WSL
// launcher, which reads them from stdin and so never needs the variable.
describe.skipIf(shell.commandTransport === 'stdin')('the agent command in a variable', () => {
  it.each([
    {
      name: 'backslashes in single quotes and a quoted heredoc',
      command: String.raw`printf '%s\n' 'a\\b c\\\\d' "x\\\"y"
cat <<'EOF'
[^"\\]
EOF`,
      output: String.raw`a\\b c\\\\d
x\"y
[^"\\]
`,
    },
    { name: 'a status of its own', command: 'echo before; exit 3', output: 'before\n' },
    {
      name: 'nothing of the variable in the programs it starts',
      command: `env | grep -c ${BASH_COMMAND_ENV} || true`,
      output: '0\n',
    },
  ])('runs $name as a script file would', async ({ command, output }) => {
    const script = path.join(await temporaryTestDirectory('ow-bash-command-'), 'command.sh')
    writeFileSync(script, command)

    const fromVariable = runFromVariable(command)
    const fromScript = spawnSync(shell.shell, [script], {
      encoding: 'utf8',
      env: getSafeChildEnv(),
      windowsHide: true,
    })

    expect(fromVariable.stdout).toBe(output)
    expect(fromVariable.stdout).toBe(fromScript.stdout)
    expect(fromVariable.status).toBe(fromScript.status)
  })

  it('fails instead of running nothing when the variable never reaches bash', () => {
    const missing = spawnSync(shell.shell, [...shell.args, BASH_COMMAND_FROM_ENV], {
      encoding: 'utf8',
      env: getSafeChildEnv(),
      windowsHide: true,
    })

    expect(missing.status).not.toBe(0)
    expect(missing.stderr).toContain(BASH_COMMAND_ENV)
  })
})
