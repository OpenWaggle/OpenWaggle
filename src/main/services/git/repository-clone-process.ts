import type { RepositoryCloneResult } from '@shared/types/repository-clone'
import { type GitExecResult, networkGitOptions, runGit } from '../../adapters/git/run-git'
import { platformPath } from '../../platform/platform-services'
import { runBoundedGitMutation } from './git-mutation-bounds'
import type { OwnedCloneDirectory } from './repository-clone-directory'
import type { createGitCloneProgressParser } from './repository-clone-progress'

/*
 * Running `git clone` for a directory a clone claimed (issue #702 stories 67 and 69), shared by
 * provider clones (`repository-clone.ts`) and plain-git URL clones (`repository-clone-plain.ts`).
 */

/** Ten minutes: cloning a large repository transfers full packfiles. */
const CLONE_TIMEOUT_MS = 10 * 60_000

export interface ActiveClone {
  readonly controller: AbortController
  cancelled: boolean
}

function failedOutcome(
  code: Extract<RepositoryCloneResult, { readonly ok: false }>['code'],
  message: string,
) {
  const failed: RepositoryCloneResult = { ok: false, code, message }
  return failed
}

/** Adjusts a classified clone outcome when the Session Host stopped Git while draining. */
export function finalizeCloneOutcome(
  classified: RepositoryCloneResult,
  stopped: 'host-stopping' | 'limit' | null,
  cancelled: boolean,
) {
  if (!classified.ok && stopped === 'host-stopping' && !cancelled) {
    return failedOutcome(
      'unknown',
      'OpenWaggle stopped the clone because the Session Host was restarting or shutting down. Try again.',
    )
  }
  return classified
}

/**
 * Runs `git clone` for a directory this call claimed: streams progress, classifies a failure, and
 * removes that directory unless the clone succeeded. Shared by provider and plain-git clones.
 */
export async function runGitCloneProcess(input: {
  readonly invocation: { readonly args: string[]; readonly env: Record<string, string> }
  readonly fullPath: string
  readonly active: ActiveClone
  readonly parser: ReturnType<typeof createGitCloneProgressParser>
  readonly owned: OwnedCloneDirectory
  readonly removeOwned: (directory: OwnedCloneDirectory) => Promise<void>
  readonly classifyFailure: (failure: {
    readonly result: GitExecResult
    readonly stderrTail: string
  }) => RepositoryCloneResult
}) {
  const { invocation, fullPath, active, parser, owned, removeOwned } = input
  const parentCwd = platformPath().dirname(fullPath)
  try {
    const { value: classified, stopped } = await runBoundedGitMutation(
      CLONE_TIMEOUT_MS,
      async () => {
        const result = await runGit(parentCwd, invocation.args, {
          ...networkGitOptions(CLONE_TIMEOUT_MS, invocation.env),
          signal: active.controller.signal,
          onStderrChunk: (chunk) => parser.push(chunk),
        })
        const stderrTail = parser.finish()
        if (result.code === 0 && !active.cancelled) {
          const ok: RepositoryCloneResult = { ok: true, projectPath: fullPath, cloned: true }
          return ok
        }
        return input.classifyFailure({ result, stderrTail })
      },
    )
    const outcome = finalizeCloneOutcome(classified, stopped, active.cancelled)
    if (!outcome.ok) await removeOwned(owned)
    return outcome
  } catch (error) {
    await removeOwned(owned)
    throw error
  }
}
