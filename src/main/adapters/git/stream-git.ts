import { type ChildProcess, spawn } from 'node:child_process'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import { getEnvWithOverrides } from '../../env'
import { noteGitMutationChildStopped } from '../../services/git/git-mutation-bounds'
import { superviseGitChild } from './git-process-tree'
import { childLimits, type GitExecResult, type RunGitOptions, supervisedChild } from './run-git'

/** Standard error kept for the answer; Git's messages are short, a runaway one is cut. */
const MAX_STDERR_UNITS = 64 * 1024

/** Keeps the start of Git's standard error, and returns what it kept. */
function collectStderr(child: ChildProcess) {
  const kept = { text: '' }
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (text: string) => {
    if (kept.text.length < MAX_STDERR_UNITS) {
      kept.text += text.slice(0, MAX_STDERR_UNITS - kept.text.length)
    }
  })
  return kept
}

function writeInput(child: ChildProcess, input: string | undefined) {
  if (input === undefined) return
  child.stdin?.on('error', () => undefined)
  child.stdin?.end(input)
}

/**
 * Runs Git like `runGit`, under the same limits, drain grace and process-tree stop (ADR 0079), but
 * hands its standard output to `onStdout` as it arrives instead of buffering it, for output with no
 * useful fixed bound, such as a diff the caller cuts per file. The answer's `stdout` is empty.
 */
export async function streamGit(
  projectPath: string,
  args: readonly string[],
  onStdout: (chunk: Buffer) => void,
  options: RunGitOptions = {},
) {
  // Hooks, filters and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const limits = childLimits(options)
  const child = spawn('git', args, {
    cwd: projectPath,
    ...(options.env ? { env: getEnvWithOverrides(options.env) } : {}),
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
  const supervision = superviseGitChild(supervisedChild(child), limits)
  child.stdout?.on('data', onStdout)
  const stderr = collectStderr(child)
  writeInput(child, options.input)
  const outcome = await new Promise<{ readonly code: number | null; readonly error?: Error }>(
    (resolve) => {
      child.once('error', (error) => resolve({ code: null, error }))
      child.once('close', (code) => resolve({ code }))
    },
  )
  try {
    // A lock the caller holds is released only after a stopped child's processes are gone.
    await supervision.gone()
  } finally {
    supervision.dispose()
  }
  const stop = supervision.stoppedBy()
  const result: GitExecResult = {
    stdout: '',
    stderr: outcome.error?.message ?? stderr.text,
    code: outcome.code ?? 1,
    ...(outcome.code === null ? { executionFailed: true } : {}),
    ...(stop === 'timeout' ? { timedOut: true } : {}),
    ...(stop === 'abort' ? { aborted: true } : {}),
  }
  noteGitMutationChildStopped(result)
  return result
}
