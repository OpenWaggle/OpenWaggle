import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'

const execFile = promisify(execFileCallback)

/**
 * Whether `ancestor` is reachable from `descendant`.
 *
 * Shared by the commit-policy range resolution and the upstream-merge attribution, which must agree
 * on what "already contained in the base branch" means.
 */
export async function isAncestor(cwd: string, ancestor: string, descendant: string) {
  try {
    await execFile('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd })
    return true
  } catch {
    return false
  }
}

/** The best common ancestor of `left` and `right`, or undefined when they share no history. */
export async function mergeBase(cwd: string, left: string, right: string) {
  try {
    const { stdout } = await execFile('git', ['merge-base', left, right], { cwd })
    const base = stdout.trim()
    return base.length > 0 ? base : undefined
  } catch {
    return undefined
  }
}
