import { runGit } from '../adapters/git/run-git'

/*
 * Whether a Session that links a request works on the request's head branch now (issue #702 story
 * 33): the detail's "Open in Changes" shows only for such a Session. Git answers at the time of
 * the read; nothing is remembered, so a Session that switched branch since answers false.
 */

/** The branch a folder has checked out, or null when it has none (detached, missing, not Git). */
export type CheckoutBranchReader = (folder: string) => Promise<string | null>

/** A local read; it never reaches a remote, so a short bound only guards a wedged Git. */
const BRANCH_READ_TIMEOUT_MS = 5_000

export const readCheckoutBranch: CheckoutBranchReader = async (folder) => {
  try {
    const result = await runGit(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      timeoutMs: BRANCH_READ_TIMEOUT_MS,
    })
    const branch = result.stdout.trim()
    return result.code === 0 && branch !== '' ? branch : null
  } catch {
    return null
  }
}

interface LinkedRequestHead {
  readonly provider: string | null
  readonly number: number | null
  readonly headRef: string | null
}

/**
 * Whether `branch` is the request's head here: the head's own name, as a same-repository request
 * is checked out, or the name Work on this gives a fork's head (`pr-7-feature`, `mr-7-feature`;
 * change-request-work-on-branch.ts).
 */
export function isRequestHeadBranch(branch: string | null, head: LinkedRequestHead) {
  if (branch === null || head.headRef === null) return false
  if (branch === head.headRef) return true
  if (head.number === null) return false
  const prefix = head.provider === 'gitlab' ? 'mr' : 'pr'
  return branch === `${prefix}-${String(head.number)}-${head.headRef}`
}
