import type { GitChangeStats, GitDiffResult } from '@shared/types/git'
import { resolveDefaultBranchRevision } from './default-ref'
import { isGitRepository, runGit } from './shared'
import { GIT_RAW_PATHS, NUMSTAT_OPTIONS } from './status-constants'
import { type LineStats, parseNumstat } from './status-parse'
import { numstatRead } from './status-untracked-stats'
import { NOT_A_REPOSITORY_MESSAGE } from './status-work-tree'
import { getWorkingTreeDiff } from './working-tree-diff'

async function resolveAutomaticOrExplicitBase(projectPath: string, baseRef: string) {
  const requested = baseRef.trim()
  const automatic = requested === ''
  const resolved = automatic ? await resolveDefaultBranchRevision(projectPath) : requested
  return { automatic, resolved }
}

async function resolveMergeBaseAgainstHead(projectPath: string, baseRef: string) {
  const [verify, headResult] = await Promise.all([
    runGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`]),
    runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD']),
  ])
  if (verify.code !== 0) return { ok: false as const, code: 'bad-revision' as const }
  if (headResult.code !== 0) return { ok: true as const, mergeBase: null }

  const mergeBaseResult = await runGit(projectPath, ['merge-base', baseRef, 'HEAD'])
  const mergeBase = mergeBaseResult.code === 0 ? mergeBaseResult.stdout.trim() : ''
  const headSha = headResult.stdout.trim()
  return {
    ok: true as const,
    mergeBase: mergeBase.length > 0 && mergeBase !== headSha ? mergeBase : null,
  }
}

/**
 * Combined branch + working-tree diff from the merge-base with `baseRef` (or the default branch)
 * through uncommitted edits and untracked files. Falls back to the working-tree diff when already
 * on the default branch or when no default branch resolves.
 */
export async function getGitAllChangesDiff(projectPath: string, baseRef: string) {
  if (!(await isGitRepository(projectPath))) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'not-git-repo',
      message: NOT_A_REPOSITORY_MESSAGE,
    }
    return failure
  }

  const { automatic, resolved } = await resolveAutomaticOrExplicitBase(projectPath, baseRef)
  if (resolved === null || resolved === '') {
    const fallback = await getWorkingTreeDiff(projectPath)
    const returned: GitDiffResult =
      fallback.ok && automatic ? { ...fallback, automaticFellBackToWorkingTree: true } : fallback
    return returned
  }

  const resolvedBase = await resolveMergeBaseAgainstHead(projectPath, resolved)
  if (!resolvedBase.ok) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${resolved}" could not be resolved.`,
    }
    return failure
  }

  if (resolvedBase.mergeBase === null) {
    const workingTree = await getWorkingTreeDiff(projectPath)
    const returned: GitDiffResult =
      workingTree.ok && automatic
        ? { ...workingTree, resolvedBaseRef: resolved, automaticFellBackToWorkingTree: true }
        : workingTree
    return returned
  }

  const combined = await getWorkingTreeDiff(projectPath, resolvedBase.mergeBase)
  if (!combined.ok) return combined
  return {
    ...combined,
    ...(automatic ? { resolvedBaseRef: resolved } : {}),
  } satisfies GitDiffResult
}

/**
 * Combined branch + working-tree stats relative to the default branch merge-base, computed only
 * when HEAD has diverged from the default branch so Header and Session Summary match Changes `All`.
 */
export async function readBranchChangesStats(
  projectPath: string,
  branch: string,
  untrackedNumstat: ReadonlyMap<string, LineStats>,
) {
  if (branch === 'unknown') return undefined
  const defaultRef = await resolveDefaultBranchRevision(projectPath)
  if (!defaultRef) return undefined
  const normalizedDefault = defaultRef.replace(/^origin\//u, '')
  if (branch === defaultRef || branch === normalizedDefault) return undefined

  const resolvedBase = await resolveMergeBaseAgainstHead(projectPath, defaultRef)
  if (!resolvedBase.ok || resolvedBase.mergeBase === null) return undefined

  const numstatResult = await runGit(
    projectPath,
    [...GIT_RAW_PATHS, 'diff', '--no-relative', ...NUMSTAT_OPTIONS, resolvedBase.mergeBase, '--'],
    numstatRead(true),
  )
  if (numstatResult.code !== 0) return undefined

  const statsByPath = new Map(parseNumstat(numstatResult.stdout))
  for (const [filePath, stats] of untrackedNumstat) {
    if (!statsByPath.has(filePath)) statsByPath.set(filePath, stats)
  }
  let additions = 0
  let deletions = 0
  for (const stats of statsByPath.values()) {
    additions += stats.additions
    deletions += stats.deletions
  }
  const result: GitChangeStats = { filesChanged: statsByPath.size, additions, deletions }
  return result
}
