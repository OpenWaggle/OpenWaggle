import type { GitWorkingTreeMutationFailure } from '@shared/types/git'

export function workingTreeFailure(code: GitWorkingTreeMutationFailure['code'], message: string) {
  return { ok: false, code, message } satisfies GitWorkingTreeMutationFailure
}
