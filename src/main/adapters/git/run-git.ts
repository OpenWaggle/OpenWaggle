import { DOUBLE_FACTOR } from '@shared/constants/math'
import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import type { PlatformError } from 'effect/PlatformError'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import { readEnvironmentVariables } from '../../env'
import { homeDirectory } from '../platform/platform-info'
import { failureCode } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'
import {
  gitMutationChildBound,
  noteGitMutationChildStopped,
} from '../../services/git/git-mutation-bounds'
import { gitChildEnvironment } from './git-child-environment'
import { gitChildHookOptions } from './git-child-hooks'
import { type GitChildStop, superviseGitChild } from './git-process-tree'
import { type GitChildEnd, runSupervisedGit } from './supervised-git-child'

const MODULE_VALUE_5 = 5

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
  /**
   * Why Git could not start, or its pipes failed: the system's error code (`ENOENT`, `EACCES`) or,
   * without one, the platform's reason (`PermissionDenied`). Never the error's message, which
   * names paths and arguments. Absent when Git ran, whatever its exit.
   */
  readonly executionError?: string
}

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
  /** Optional observer for live stderr chunks (used for `--progress` reporting); drops buffered stderr past maxBuffer. */
  readonly onStderrChunk?: (chunk: string) => void
}

/** The child's timeout and signal: its own, bounded by the Git mutation it runs in, if any. */
export function childLimits(options: RunGitOptions) {
  const bound = gitMutationChildBound(options.timeoutMs)
  const timeoutMs = bound ? bound.timeoutMs : options.timeoutMs
  const signals = [options.signal, bound?.signal].filter((signal) => signal !== undefined)
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  return { timeoutMs, signal }
}

const SYSTEM_ERROR_CODE = /^E[A-Z0-9]+$/

/** The code a log or an error may carry for a Git child that could not run; see `executionError`. */
function executionErrorOf(error: PlatformError) {
  const code = failureCode(error)
  return code !== undefined && SYSTEM_ERROR_CODE.test(code) ? code : error.reason._tag
}

/**
 * Why a Git child did not succeed, in words an error or a log line may carry: its time limit, a
 * cancel, its output limit, the code it could not start with, or its exit code. Never its output.
 */
export function gitFailureReason(result: GitExecResult) {
  if (result.timedOut === true) return 'Git ran past its time limit and was stopped'
  if (result.aborted === true) return 'Git was stopped because its operation was cancelled'
  if (result.maxBufferExceeded === true) return 'Git printed more than its output limit'
  if (result.executionError !== undefined) return `Git could not run (${result.executionError})`
  if (result.executionFailed === true) return 'Git did not exit normally'
  return `Git exited with code ${String(result.code)}`
}

/** What a caller reads of a Git child's end: its output, its code and why it ended early. */
function gitExecResult(end: GitChildEnd, stop: GitChildStop | null) {
  const exitCode = end.exit?._tag === 'Exited' ? end.exit.code : null
  const result: GitExecResult = {
    stdout: end.stdout,
    stderr: end.stderr,
    code: exitCode ?? 1,
    ...(end.maxBufferExceeded ? { maxBufferExceeded: true } : {}),
    ...(stop === 'timeout' ? { timedOut: true } : {}),
    ...(stop === 'abort' ? { aborted: true } : {}),
    ...(exitCode === null || end.maxBufferExceeded ? { executionFailed: true } : {}),
    ...(end.error === null ? {} : { executionError: executionErrorOf(end.error) }),
  }
  return result
}

export async function runGit(projectPath: string, args: string[], options: RunGitOptions = {}) {
  const maxBuffer = options.maxBuffer ?? DEFAULT_GIT_MAX_BUFFER
  // Hooks and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const limits = childLimits(options)
  const end = await runPlatformEffect(
    runSupervisedGit({
      cwd: projectPath,
      args: [...gitChildHookOptions(), ...args],
      env: gitChildEnvironment(options.env),
      ...(options.input === undefined ? {} : { input: options.input }),
      ...(options.onStderrChunk === undefined
        ? {}
        : { onStderrChunk: options.onStderrChunk, stderrPastLimit: 'drop' as const }),
      maxBuffer,
      // A stopped child ends with every process it started, such as a hook and its children.
      supervise: (child) => superviseGitChild(child, limits),
    }),
  )
  const result = gitExecResult(end, end.stoppedBy)
  if (result.code !== 0 || result.executionFailed === true) noteGitMutationChildStopped(result)
  return result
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

const SSH_CONFIG_TIMEOUT_MS = 5000

/**
 * Options for a git command that reaches the network.
 *
 * Bounded and never allowed to prompt. Without this a command blocks for git's own connect timeout -
 * minutes - or forever on a credential prompt, and these calls sit on interactive paths. Defined once
 * so a new network call cannot quietly omit it.
 */
export function networkGitOptions(
  timeoutMs: number,
  /** More variables for this command, such as a host credential's (`git-host-credential.ts`). */
  env: Readonly<Record<string, string>> = {},
) {
  const options: RunGitOptions = {
    timeoutMs,
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '' },
  }
  return options
}

/**
 * Ensures SSH never hangs waiting on an interactive passphrase or host-key prompt during
 * automated clones. The default applies only when the person has chosen no SSH command of their
 * own (`GIT_SSH`, `GIT_SSH_COMMAND` or Git's `core.sshCommand`), because `GIT_SSH_COMMAND`
 * outranks the other two and would silently replace their choice.
 */
export async function batchSshEnvironment() {
  const chosen = readEnvironmentVariables(['GIT_SSH', 'GIT_SSH_COMMAND'])
  if (chosen.GIT_SSH?.trim() || chosen.GIT_SSH_COMMAND?.trim()) return {}
  const configured = await runGit(homeDirectory(), ['config', '--get', 'core.sshCommand'], {
    timeoutMs: SSH_CONFIG_TIMEOUT_MS,
  }).catch(() => null)
  if (configured?.code === 0 && configured.stdout.trim() !== '') return {}
  return { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }
}
