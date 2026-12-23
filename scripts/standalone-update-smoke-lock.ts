/**
 * The update smoke's lock step (ADR 0095): the Session Host an update started holds no update
 * lock, and an update refuses while another process holds it, as `install.sh` would. It needs
 * util-linux `flock`, which macOS lacks, so without it the step is skipped and says why.
 */

interface CommandResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

const EXIT_CONFLICT = 6
const BUSY_MESSAGE = 'Another OpenWaggle install or update is changing'

export interface LockStepInput {
  readonly lockFile: string
  readonly launcher: string
  readonly env: NodeJS.ProcessEnv
  /** The environment of an update that would otherwise go ahead. */
  readonly updateEnv: NodeJS.ProcessEnv
  readonly run: (
    command: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
  ) => Promise<CommandResult>
  readonly log: (line: string) => void
}

function failure(step: string, result: CommandResult) {
  return new Error(
    `${step}: exit ${String(result.exitCode)}.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
  )
}

/** Runs the lock step, or skips it without `flock`; returns which. */
export async function smokeUpdateLock(input: LockStepInput) {
  const probe = await input.run('/bin/sh', ['-c', 'command -v flock'], input.env)
  if (probe.exitCode !== 0) {
    input.log(
      'standalone-update-smoke: skipped the update lock step: flock (util-linux) is not installed\n',
    )
    return 'skipped'
  }
  const free = await input.run('flock', ['-n', input.lockFile, 'true'], input.env)
  if (free.exitCode !== 0) throw failure('flock after the update (the Host holds the lock?)', free)
  const locked = await input.run(
    'flock',
    ['-n', input.lockFile, input.launcher, 'update', '--yes'],
    input.updateEnv,
  )
  if (locked.exitCode !== EXIT_CONFLICT || !locked.stderr.includes(BUSY_MESSAGE)) {
    throw failure('openwaggle update while another process holds the lock', locked)
  }
  return 'checked'
}
