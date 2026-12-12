import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { DOUBLE_FACTOR } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import { safeDecodeUnknown } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import { errorCode } from '@shared/utils/node-error'
import type { UncheckedFields } from '@shared/types/unchecked-fields'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import { gitChildEnvironment } from './git-child-environment'
import { gitChildHookOptions } from './git-child-hooks'
import { type GitChildStop, type SupervisedChild, superviseGitChild } from './git-process-tree'
import {
  gitMutationChildBound,
  noteGitMutationChildStopped,
} from '../../services/git/git-mutation-bounds'

const MODULE_VALUE_5 = 5

export const execFileAsync = promisify(execFile)
export const DEFAULT_GIT_MAX_BUFFER = MODULE_VALUE_5 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE
/** Larger buffer for diff output, which can dwarf status/porcelain output. */
export const DIFF_GIT_MAX_BUFFER = 8 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE

export interface GitExecResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
  /**
   * The command produced more output than `maxBuffer` allowed and was killed.
   *
   * Node reports this with a non-numeric error code, which normalises to `code: 1` and an empty
   * stderr - indistinguishable from an ordinary git failure. Callers that can hit it (diffs of
   * generated files, lockfiles, large vendored changes) need to tell the user their output was
   * too large rather than that git failed for no stated reason.
   */
  readonly maxBufferExceeded?: boolean
  /** The command was killed for exceeding `timeoutMs`, rather than failing on its own terms. */
  readonly timedOut?: boolean
  /** The owning operation was cancelled and the Git child was terminated. */
  readonly aborted?: boolean
  /** The child never returned a normal numeric Git exit status (for example ENOENT/EAGAIN/signal). */
  readonly executionFailed?: boolean
}

/** Node's error code when a child is killed for exceeding `maxBuffer`. */
const MAX_BUFFER_ERROR_CODE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'

export interface RunGitOptions {
  readonly maxBuffer?: number
  /** Extra environment variables (e.g. GIT_INDEX_FILE for a scratch index). */
  readonly env?: Readonly<Record<string, string>>
  /**
   * Kill the command after this long.
   *
   * Required for anything that talks to a remote. Without it a command reaching the network blocks
   * for git's own connect timeout - minutes - or forever on a credential prompt, and these calls sit
   * on interactive paths: a diff load, a cached status refresh, the gate a Commit & push waits for.
   */
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  /** Exact bytes written to Git's standard input, used for NUL-delimited path lists. */
  readonly input?: string
}

interface GitExecOptions {
  readonly cwd: string
  readonly maxBuffer: number
  readonly env?: NodeJS.ProcessEnv
}

function execFileWithInput(args: string[], options: GitExecOptions, input: string) {
  let started: SupervisedChild | undefined
  const pending = new Promise<{ readonly stdout: string; readonly stderr: string }>(
    (resolve, reject) => {
      const child = execFile('git', args, options, (error, stdout, stderr) => {
        if (error) {
          /*
           * Real child-process errors normally repeat stdout/stderr in the callback arguments, but
           * execution failures and test doubles may expose the useful diagnostics only on the Error.
           * Do not replace those diagnostics with empty callback strings: commit error mapping needs
           * the original Git message (for example "nothing to commit") to remain structured.
           */
          const decodedError = safeDecodeUnknown(jsonObjectSchema, error)
          const errorOutput: UncheckedFields<GitExecFailure> = decodedError.success
            ? decodedError.data
            : {}
          reject(
            Object.assign(error, {
              stdout: stdout || (typeof errorOutput.stdout === 'string' ? errorOutput.stdout : ''),
              stderr: stderr || (typeof errorOutput.stderr === 'string' ? errorOutput.stderr : ''),
            }),
          )
          return
        }
        resolve({ stdout, stderr })
      })
      child?.stdin?.on('error', reject)
      child?.stdin?.end(input)
      started = supervisedChild(child)
    },
  )
  return { pending, child: started }
}

/** A started child's pid, exit and output pipes; undefined for a test double without them. */
export function supervisedChild(child: unknown) {
  if (!(child instanceof EventEmitter)) return undefined
  const pid: unknown = Reflect.get(child, 'pid')
  const destroy = (name: 'stdout' | 'stderr') => {
    const stream: unknown = Reflect.get(child, name)
    if (stream instanceof Readable) stream.destroy()
  }
  const supervised: SupervisedChild = {
    pid: typeof pid === 'number' ? pid : undefined,
    onExit: (listener) => {
      child.once('exit', listener)
    },
    destroyOutput: () => {
      destroy('stdout')
      destroy('stderr')
    },
  }
  return supervised
}

function startGit(args: string[], options: GitExecOptions, input: string | undefined) {
  if (input !== undefined) return execFileWithInput(args, options, input)
  const pending = execFileAsync('git', args, options)
  // `promisify(execFile)` attaches the child to its promise.
  return { pending, child: supervisedChild(Reflect.get(pending, 'child')) }
}

function normalizeGitSuccess(output: string | { stdout?: string; stderr?: string }) {
  if (typeof output === 'string') {
    const result: GitExecResult = { stdout: output, stderr: '', code: 0 }
    return result
  }
  const result: GitExecResult = {
    stdout: output.stdout ?? '',
    stderr: output.stderr ?? '',
    code: 0,
  }
  return result
}

/** The fields Node's `execFile` puts on a failed Git run that its normalisation reads. */
interface GitExecFailure {
  readonly message: string
  readonly name: string
  readonly stdout: string
  readonly stderr: string
  readonly killed: boolean
  readonly signal: string
}

function normalizeGitError(error: unknown) {
  const result = safeDecodeUnknown(jsonObjectSchema, error)
  if (!result.success) {
    const returned: GitExecResult = {
      stdout: '',
      stderr: error instanceof Error ? error.message : 'Git command failed',
      code: 1,
    }
    return returned
  }

  const value: UncheckedFields<GitExecFailure> = result.data
  const code = errorCode(error)
  const fallbackMessage = typeof value.message === 'string' ? value.message : 'Git command failed'
  const returned: GitExecResult = {
    stdout: typeof value.stdout === 'string' ? value.stdout : '',
    stderr: typeof value.stderr === 'string' ? value.stderr : fallbackMessage,
    code: typeof code === 'number' ? code : 1,
    ...(code === MAX_BUFFER_ERROR_CODE ? { maxBufferExceeded: true } : {}),
    ...(wasKilledForTimeout(value) ? { timedOut: true } : {}),
    ...(value.name === 'AbortError' || code === 'ABORT_ERR' ? { aborted: true } : {}),
    ...(typeof code !== 'number' ? { executionFailed: true } : {}),
  }
  return returned
}

/**
 * Whether the command was killed for exceeding its timeout.
 *
 * Node reports a timeout kill with `killed: true` and a signal rather than an exit status, so it
 * normalised to `code: 1` with an empty stderr - a caller could not tell "the remote is unreachable"
 * from "git failed for no stated reason", and neither could the user reading the toast.
 */
function wasKilledForTimeout(value: UncheckedFields<GitExecFailure>) {
  return value.killed === true && typeof value.signal === 'string'
}

/** The child's timeout and signal: its own, bounded by the Git mutation it runs in, if any. */
export function childLimits(options: RunGitOptions) {
  const bound = gitMutationChildBound(options.timeoutMs)
  const timeoutMs = bound ? bound.timeoutMs : options.timeoutMs
  const signals = [options.signal, bound?.signal].filter((signal) => signal !== undefined)
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  return { timeoutMs, signal }
}

/** A failure for a child this module stopped, with the reason a caller reads. */
function stoppedResult(error: unknown, stop: GitChildStop | null) {
  const result = normalizeGitError(error)
  if (stop === 'timeout') return { ...result, timedOut: true } satisfies GitExecResult
  if (stop === 'abort') return { ...result, aborted: true } satisfies GitExecResult
  return result
}

export async function runGit(projectPath: string, args: string[], options: RunGitOptions = {}) {
  const maxBuffer = options.maxBuffer ?? DEFAULT_GIT_MAX_BUFFER
  // Hooks and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const limits = childLimits(options)
  const env = gitChildEnvironment(options.env)
  const execOptions: GitExecOptions = { cwd: projectPath, maxBuffer, ...(env ? { env } : {}) }
  const started = startGit([...gitChildHookOptions(), ...args], execOptions, options.input)
  // A stopped child ends with every process it started, such as a hook and its children.
  const supervision = superviseGitChild(started.child, limits)
  try {
    const output = await started.pending
    // Git may have finished while it was being stopped: its success stands, the commit it made too.
    await supervision.gone()
    return normalizeGitSuccess(output)
  } catch (error) {
    // A lock the caller holds is released only after a stopped child's processes are gone.
    await supervision.gone()
    const result = stoppedResult(error, supervision.stoppedBy())
    noteGitMutationChildStopped(result)
    return result
  } finally {
    supervision.dispose()
  }
}

export async function isGitRepository(projectPath: string) {
  const result = await runGit(projectPath, ['rev-parse', '--is-inside-work-tree'])
  const value: boolean = result.code === 0 && result.stdout.trim() === 'true'
  return value
}

export function stripSurroundingQuotes(value: string) {
  if (value.length >= DOUBLE_FACTOR && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replaceAll('\\"', '"')
  }
  return value
}

/**
 * Options for a git command that reaches the network.
 *
 * Bounded and never allowed to prompt. Without this a command blocks for git's own connect timeout -
 * minutes - or forever on a credential prompt, and these calls sit on interactive paths. Defined once
 * so a new network call cannot quietly omit it.
 */
export function networkGitOptions(timeoutMs: number) {
  const options: RunGitOptions = {
    timeoutMs,
    env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
  }
  return options
}
