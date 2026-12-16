import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  createLocalBashOperations,
  getShellConfig,
  SHELL_COMMAND_ENV_VAR,
} from '@earendil-works/pi-coding-agent'
import { describe, expect, it } from 'vitest'
import { getSafeChildEnv } from '../../../../env'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'

/*
 * What the agent's command does when Pi's bash tool runs it, compared with the same lines run from
 * a script file, which Bash reads unchanged. On Windows `bash -c <command>` lost every second
 * backslash to the MSYS command-line parser (#583); Pi 1.10 hands Git Bash the command in
 * `PI_BASH_COMMAND` instead (earendil-works/pi#12340), and OpenWaggle passes the command to Pi as
 * the agent wrote it (pi-run-session.ts).
 */
const shell = getShellConfig()

async function runThroughPi(command: string, cwd: string) {
  const chunks: Buffer[] = []
  const { exitCode } = await createLocalBashOperations().exec(command, cwd, {
    onData: (data) => chunks.push(data),
    env: getSafeChildEnv(),
  })
  return { stdout: Buffer.concat(chunks).toString('utf8'), status: exitCode }
}

// Runs wherever Pi finds a bash it does not feed over stdin: everywhere but the legacy WSL
// launcher.
describe.skipIf(shell.commandTransport === 'stdin')("the agent command through Pi's bash", () => {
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
      name: "nothing of Pi's variable in the programs it starts",
      command: `env | grep -c ${SHELL_COMMAND_ENV_VAR} || true`,
      output: '0\n',
    },
  ])('runs $name as a script file would', async ({ command, output }) => {
    const directory = await temporaryTestDirectory('ow-bash-command-')
    const script = path.join(directory, 'command.sh')
    writeFileSync(script, command)

    const throughPi = await runThroughPi(command, directory)
    const fromScript = spawnSync(shell.shell, [script], {
      encoding: 'utf8',
      env: getSafeChildEnv(),
      windowsHide: true,
    })

    expect(throughPi.stdout).toBe(output)
    expect(throughPi.stdout).toBe(fromScript.stdout)
    expect(throughPi.status).toBe(fromScript.status)
  })
})

// Git Bash on Windows, where Pi uses the variable.
describe.skipIf(shell.commandTransport !== 'env')("Pi's Git Bash runner", () => {
  it('fails instead of running nothing when the variable never reaches bash', () => {
    const missing = spawnSync(shell.shell, shell.args, {
      encoding: 'utf8',
      env: getSafeChildEnv(),
      windowsHide: true,
    })

    expect(missing.status).not.toBe(0)
    expect(missing.stderr).toContain(SHELL_COMMAND_ENV_VAR)
  })
})
