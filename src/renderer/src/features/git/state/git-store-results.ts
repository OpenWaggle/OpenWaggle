import { match } from '@diegogbrisa/ts-match'
import type {
  GitBranchMutationFailure,
  GitBranchMutationResult,
  GitCommitFailure,
  GitCommitResult,
} from '@shared/types/git'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/** How the Git store turns a commit's or branch action's outcome into the result it returns. */

/** The Host's reason without Electron's transport prefix, or `fallback` when it gave none. */
export function getErrorMessage(error: unknown, fallback: string) {
  return ipcFailureMessage(error, fallback)
}

function gitCommitFailureFromError(error: unknown) {
  return {
    ok: false,
    code: 'unknown',
    message: getErrorMessage(error, 'Commit failed.'),
  } satisfies GitCommitFailure
}

function gitBranchFailureFromError(error: unknown) {
  const failure: GitBranchMutationFailure = {
    ok: false,
    code: 'unknown',
    message: getErrorMessage(error, 'Branch operation failed.'),
  }
  return failure
}

export async function resolveGitCommitResult(
  resultPromise: Promise<GitCommitResult>,
  onSuccess: () => Promise<unknown>,
) {
  const result = await match
    .promise(resultPromise)
    .with({ ok: true }, async (commitResult) => {
      await onSuccess()
      return commitResult
    })
    .with({ ok: false }, (commitResult) => commitResult)
    .safeExhaustive()

  return match(result)
    .with({ ok: true }, ({ value }) => value)
    .with({ ok: false }, ({ error }) => gitCommitFailureFromError(error))
    .exhaustive()
}

export async function resolveGitBranchMutationResult(
  resultPromise: Promise<GitBranchMutationResult>,
  onSuccess: () => Promise<unknown>,
) {
  const result = await match
    .promise(resultPromise)
    .with({ ok: true }, async (branchResult) => {
      await onSuccess()
      return branchResult
    })
    .with({ ok: false }, (branchResult) => branchResult)
    .safeExhaustive()

  return match(result)
    .with({ ok: true }, ({ value }) => value)
    .with({ ok: false }, ({ error }) => gitBranchFailureFromError(error))
    .exhaustive()
}
