/** The ranges of commits the Conventional Commit policy judges. */
import { isAncestor, mergeBase } from './git-ancestry'

/**
 * Where the policy's range starts: `from` while it is an ancestor of the head and after the bootstrap
 * baseline, else the baseline.
 */
export async function resolveEffectiveFrom(input: {
  readonly baseline: string
  readonly cwd: string
  readonly from: string
  readonly to: string
}) {
  if (!(await isAncestor(input.cwd, input.baseline, input.to))) {
    throw new Error(
      `Bootstrap baseline ${input.baseline} is not an ancestor of ${input.to}; refusing to validate pre-baseline history.`,
    )
  }

  if (
    input.from === input.baseline ||
    !(await isAncestor(input.cwd, input.from, input.to)) ||
    (await isAncestor(input.cwd, input.from, input.baseline))
  ) {
    return input.baseline
  }

  return input.from
}

/**
 * Where the subject rule starts: the branch's own commits. When the base moved on after the branch
 * left it, as it does whenever main gets a commit while a pull request waits, CI's `from` is no
 * longer an ancestor and the range falls back to the baseline, so every base commit since then was
 * judged again: one squash merge on main titled "Merge pull request #N" failed every such pull
 * request. The subjects are judged from where the branch left the base instead. The release-intent
 * rules keep the whole range, so a merge of an older base commit cannot narrow what they see.
 * `from` must be the base branch's own history (CI passes the pull request's `base.sha`): the
 * commits this skips are those `from` already holds.
 */
export async function resolveSubjectFrom(input: {
  readonly baseline: string
  readonly cwd: string
  readonly effectiveFrom: string
  readonly from: string
  readonly to: string
}) {
  if (input.effectiveFrom === input.from) return input.effectiveFrom
  if (await isAncestor(input.cwd, input.from, input.baseline)) return input.effectiveFrom
  const forkPoint = await mergeBase(input.cwd, input.from, input.to)
  return forkPoint !== undefined && (await isAncestor(input.cwd, input.baseline, forkPoint))
    ? forkPoint
    : input.effectiveFrom
}
