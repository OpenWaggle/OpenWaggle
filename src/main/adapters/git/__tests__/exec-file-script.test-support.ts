/**
 * A child of main code answered from a script a test wrote for Node's `execFile` (ADR 0083), for
 * `installFakeChildProcesses`.
 */
import { type FakeChildAnswer, type FakeChildProcess } from '../../../test-support/platform-doubles'

type ExecFileCallback = (error: unknown, stdout?: string, stderr?: string) => void

/** A field of an `execFile` error a script set, read whatever the error's type. */
function field(error: unknown, name: string) {
  const value: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, name) : undefined
  return value
}

/**
 * The answer Node's `execFile` would have given for a script's callback: an exit code on the
 * error is the child's, `ENOENT` and `EACCES` mean it could not start, and any other failure is
 * exit code 1 with the error's output or its message.
 */
function answerOfCallback(error: unknown, stdout?: string, stderr?: string) {
  if (error === null || error === undefined) {
    const answer: FakeChildAnswer = { stdout: stdout ?? '', stderr: stderr ?? '' }
    return answer
  }
  const code = field(error, 'code')
  if (code === 'ENOENT') return { notStarted: 'NotFound' } satisfies FakeChildAnswer
  if (code === 'EACCES') return { notStarted: 'PermissionDenied' } satisfies FakeChildAnswer
  const errorStdout = field(error, 'stdout')
  const errorStderr = field(error, 'stderr')
  const message = error instanceof Error ? error.message : 'The script failed.'
  const answer: FakeChildAnswer = {
    stdout: stdout || (typeof errorStdout === 'string' ? errorStdout : ''),
    stderr: stderr || (typeof errorStderr === 'string' ? errorStderr : message),
    code: typeof code === 'number' ? code : 1,
  }
  return answer
}

/**
 * Answers each child from a script written for Node's `execFile`:
 * `(command, args, { cwd, env, input }, callback)`, where the callback takes an error (with the
 * exit code as its `code`), stdout and stderr.
 */
export function answeringLikeExecFile(
  execFile: (
    command: string,
    args: string[],
    options: { readonly cwd?: string; readonly env?: unknown; readonly input?: string },
    callback: ExecFileCallback,
  ) => unknown,
) {
  const answer: FakeChildProcess = (run) =>
    new Promise<FakeChildAnswer>((resolve) => {
      execFile(
        run.command,
        [...run.args],
        {
          ...(run.cwd === undefined ? {} : { cwd: run.cwd }),
          ...(run.env === undefined ? {} : { env: run.env }),
          ...(run.input === undefined ? {} : { input: run.input }),
        },
        (error, stdout, stderr) => resolve(answerOfCallback(error, stdout, stderr)),
      )
    })
  return answer
}
