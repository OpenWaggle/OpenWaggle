import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { PlatformError } from 'effect/PlatformError'
import * as Stream from 'effect/Stream'
import { desktopShellEnvironmentReady } from '../../desktop-shell-environment-process'
import { runPlatformEffect } from '../../platform/platform-services'
import { noteGitMutationChildStopped } from '../../services/git/git-mutation-bounds'
import { gitChildEnvironment } from './git-child-environment'
import { gitChildHookOptions } from './git-child-hooks'
import { superviseGitChild } from './git-process-tree'
import { childLimits, type GitExecResult, type RunGitOptions } from './run-git'
import { runSupervisedGit } from './supervised-git-child'
import { failureMessage } from '../../platform/platform-file-errors'

/** Standard error kept for the answer; Git's messages are short, a runaway one is cut. */
const MAX_STDERR_BYTES = 64 * 1024

type StdoutReader = (
  stdout: Stream.Stream<Uint8Array, PlatformError>,
) => Effect.Effect<void, PlatformError>

/** Hands each piece of `stdout` to `onStdout` as it arrives. */
function handEach(onStdout: (chunk: Uint8Array) => void) {
  const read: StdoutReader = (stdout) =>
    Stream.runForEachArray(stdout, (chunks) =>
      Effect.sync(() => {
        for (const chunk of chunks) onStdout(chunk)
      }),
    )
  return read
}

/**
 * Runs Git like `runGit`, under the same limits, drain grace and process-tree stop (ADR 0079), but
 * hands its standard output to `onStdout` as it arrives instead of buffering it, for output with no
 * useful fixed bound, such as a diff the caller cuts per file. The answer's `stdout` is empty.
 */
export function streamGit(
  projectPath: string,
  args: readonly string[],
  onStdout: (chunk: Uint8Array) => void,
  options: RunGitOptions = {},
) {
  return runStreaming(projectPath, args, handEach(onStdout), options)
}

/**
 * Runs Git as `streamGit` does, with its standard output written to a new file at `file`, as it
 * arrives: a large output is never held in memory whole. The file is made only if nothing is at
 * that path. `writeError` says why the file could not be written (a full disk), which stops Git
 * and is the cause of its failure; null when it was written.
 */
export async function streamGitIntoFile(
  projectPath: string,
  args: readonly string[],
  file: string,
  options: RunGitOptions = {},
) {
  const written: { error: PlatformError | null } = { error: null }
  const result = await runStreaming(
    projectPath,
    args,
    (stdout) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* Stream.run(stdout, fs.sink(file, { flag: 'wx' }))
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            written.error = error
          }),
        ),
      ),
    options,
  )
  return { ...result, writeError: written.error }
}

async function runStreaming(
  projectPath: string,
  args: readonly string[],
  readStdout: (
    stdout: Stream.Stream<Uint8Array, PlatformError>,
  ) => Effect.Effect<void, PlatformError, FileSystem.FileSystem>,
  options: RunGitOptions,
) {
  // Hooks, filters and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const limits = childLimits(options)
  const end = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* runSupervisedGit({
        cwd: projectPath,
        args: [...gitChildHookOptions(), ...args],
        env: gitChildEnvironment(options.env),
        ...(options.input === undefined ? {} : { input: options.input }),
        maxBuffer: MAX_STDERR_BYTES,
        stderrPastLimit: 'drop',
        readStdout: (stdout) =>
          Effect.provideService(readStdout(stdout), FileSystem.FileSystem, fs),
        supervise: (child) => superviseGitChild(child, limits),
      })
    }),
  )
  const code = end.exit?._tag === 'Exited' ? end.exit.code : null
  const result: GitExecResult = {
    stdout: '',
    stderr: end.error === null ? end.stderr : failureMessage(end.error),
    code: code ?? 1,
    ...(code === null ? { executionFailed: true } : {}),
    ...(end.stoppedBy === 'timeout' ? { timedOut: true } : {}),
    ...(end.stoppedBy === 'abort' ? { aborted: true } : {}),
  }
  noteGitMutationChildStopped(result)
  return result
}

/**
 * Runs Git and hands each piece of its standard output to `onChunk` as it arrives, with no
 * `maxBuffer`: for output that can pass any fixed buffer, such as the status of a tree with tens
 * of thousands of untracked files. Answers Git's exit code; -1 when it could not run or was
 * stopped, with what it started, after `timeoutMs`.
 */
export async function streamGitOutput(
  cwd: string,
  args: readonly string[],
  onChunk: (chunk: Uint8Array) => void,
  timeoutMs: number,
) {
  // Hooks and credential helpers run with the user's PATH.
  await desktopShellEnvironmentReady()
  const end = await runPlatformEffect(
    runSupervisedGit({
      cwd,
      args: [...gitChildHookOptions(), ...args],
      env: gitChildEnvironment(),
      maxBuffer: MAX_STDERR_BYTES,
      stderrPastLimit: 'drop',
      readStdout: handEach(onChunk),
      supervise: (child) => superviseGitChild(child, { timeoutMs, signal: undefined }),
    }),
  )
  return end.exit?._tag === 'Exited' && end.stoppedBy === null ? end.exit.code : -1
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
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  let pending = ''
  return {
    push(chunk: Uint8Array) {
      const parts = (pending + decoder.decode(chunk, { stream: true })).split('\0')
      pending = parts.pop() ?? ''
      for (const part of parts) if (keepEmptyFields || part !== '') onEntry(part)
    },
    end() {
      pending += decoder.decode()
      if (pending !== '') onEntry(pending)
      pending = ''
    },
  }
}
