import { type ChildProcess, spawn } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import { noteGitMutationChildStopped } from '../../services/git/git-mutation-bounds'
import { gitChildEnvironment } from './git-child-environment'
import { gitChildHookOptions } from './git-child-hooks'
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
export function streamGit(
  projectPath: string,
  args: readonly string[],
  onStdout: (chunk: Buffer) => void,
  options: RunGitOptions = {},
) {
  return runStreaming(projectPath, args, (stdout) => stdout.on('data', onStdout), options)
}

/**
 * Runs Git as `streamGit` does, with its standard output going into `into`, whose backpressure
 * pauses Git while it catches up, as a file on a slower disk: a function handed every piece
 * cannot. `into` is ended when the output ends; its failure stops the output, and is the caller's
 * to read from the stream.
 */
export function streamGitInto(
  projectPath: string,
  args: readonly string[],
  into: Writable,
  options: RunGitOptions = {},
) {
  return runStreaming(
    projectPath,
    args,
    (stdout) => void pipeline(stdout, into).catch(() => undefined),
    options,
  )
}

async function runStreaming(
  projectPath: string,
  args: readonly string[],
  attach: (stdout: Readable) => void,
  options: RunGitOptions,
) {
  // Hooks, filters and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const limits = childLimits(options)
  const env = gitChildEnvironment(options.env)
  const child = spawn('git', [...gitChildHookOptions(), ...args], {
    cwd: projectPath,
    ...(env ? { env } : {}),
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
  const supervision = superviseGitChild(supervisedChild(child), limits)
  if (child.stdout) attach(child.stdout)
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

/**
 * Runs Git and hands each piece of its standard output to `onChunk` as it arrives, with no
 * `maxBuffer`: for output that can pass any fixed buffer, such as the status of a tree with tens
 * of thousands of untracked files. Answers Git's exit code; -1 when it could not run or was
 * killed after `timeoutMs`.
 */
export async function streamGitOutput(
  cwd: string,
  args: readonly string[],
  onChunk: (chunk: Buffer) => void,
  timeoutMs: number,
) {
  // Hooks and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  return new Promise<number>((resolve) => {
    const env = gitChildEnvironment()
    const child = spawn('git', [...gitChildHookOptions(), ...args], {
      cwd,
      ...(env ? { env } : {}),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: timeoutMs,
    })
    child.stdout.on('data', onChunk)
    child.on('error', () => resolve(-1))
    child.on('close', (code) => resolve(code ?? -1))
  })
}

/**
 * Splits NUL-separated output that arrives in pieces into whole entries. Empty entries are skipped,
 * or kept with `keepEmptyFields` for output of fixed-width records such as `check-attr -z`.
 */
export function nulSeparatedEntries(
  onEntry: (entry: string) => void,
  { keepEmptyFields = false }: { readonly keepEmptyFields?: boolean } = {},
) {
  // A UTF-8 character can straddle two pieces; the decoder holds its first bytes back.
  const decoder = new StringDecoder('utf8')
  let pending = ''
  return {
    push(chunk: Buffer) {
      const parts = (pending + decoder.write(chunk)).split('\0')
      pending = parts.pop() ?? ''
      for (const part of parts) if (keepEmptyFields || part !== '') onEntry(part)
    },
    end() {
      pending += decoder.end()
      if (pending !== '') onEntry(pending)
      pending = ''
    },
  }
}
