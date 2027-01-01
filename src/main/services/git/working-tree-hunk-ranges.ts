import { PINNED_DIFF_OPTIONS } from '@shared/utils/git-patch-paths'
import { runGit } from './shared'
import { GIT_LITERAL_PATHS } from './status-constants'

const HUNK_HEADER = /^@@ -(?<start>\d+)(?:,(?<count>\d+))? /gm

/** Old-side line ranges of every hunk in `patch`; an insertion (count 0) still touches its line. */
export function oldRanges(patch: string) {
  return [...patch.matchAll(HUNK_HEADER)].map((match) => {
    const start = Number(match.groups?.start ?? 0)
    const count = Number(match.groups?.count ?? 1)
    return { start, end: start + Math.max(count, 1) - 1 }
  })
}

/**
 * Whether the index still differs from HEAD inside the lines `patch` touched: a reverse apply to the
 * index failed, and this says whether that was because the index holds part of the section (so it
 * must be cleared) or holds none of it (so other staged sections stay as they are).
 */
export async function indexHoldsPartOf(repoRoot: string, filePath: string, patch: string) {
  const staged = await runGit(repoRoot, [
    ...GIT_LITERAL_PATHS,
    'diff',
    ...PINNED_DIFF_OPTIONS,
    '--cached',
    '-U0',
    '--',
    filePath,
  ])
  if (staged.code !== 0) return true
  // Output with no readable hunk header is not "nothing staged": hold the conservative answer.
  if (staged.stdout.trim().length > 0 && oldRanges(staged.stdout).length === 0) return true
  const reverted = oldRanges(patch)
  return oldRanges(staged.stdout).some((held) =>
    reverted.some((range) => held.start <= range.end && range.start <= held.end),
  )
}
