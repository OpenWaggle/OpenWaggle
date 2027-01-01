import type { GitChangeStats, GitDiffResult } from '@shared/types/git'
import { resolveDefaultBranchRevision, resolveLocalDefaultBranchRevision } from './default-ref'
import { isGitRepository, runGit } from './shared'
import { GIT_RAW_PATHS, NUMSTAT_OPTIONS } from './status-constants'
import { type LineStats, parseNumstat } from './status-parse'
import { numstatRead } from './status-untracked-stats'
import { NOT_A_REPOSITORY_MESSAGE } from './status-work-tree'
import { getWorkingTreeDiff } from './working-tree-diff'

async function resolveExistingBaseCandidate(projectPath: string, requested: string) {
  // Linked PR/MR baseRef is often a bare branch name (e.g. "develop" or "main") that may only
  // exist locally as a remote-tracking ref (`origin/<name>`). Prefer `origin/<name>` first so
  // worktrees and stale local branches compare against the tracked target, then fall back to raw.
  const candidates = requested.includes('/') ? [requested] : [`origin/${requested}`, requested]
  for (const candidate of candidates) {
    const verify = await runGit(projectPath, ['rev-parse', '--verify', `${candidate}^{commit}`])
    if (verify.code === 0) return candidate
  }
  return null
}

async function resolveAutomaticOrExplicitBase(projectPath: string, baseRef: string) {
  const requested = baseRef.trim()
  const automatic = requested === ''
  if (automatic) {
    const resolved = await resolveDefaultBranchRevision(projectPath)
    return { automatic, resolved, alreadyVerified: resolved !== null }
  }
  const resolved = await resolveExistingBaseCandidate(projectPath, requested)
  return { automatic, resolved, alreadyVerified: resolved !== null, missingRef: requested }
}

async function resolveMergeBaseAgainstHead(
  projectPath: string,
  baseRef: string,
  alreadyVerified = false,
) {
  const headResult = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (!alreadyVerified) {
    const verify = await runGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`])
    if (verify.code !== 0) return { ok: false as const, code: 'bad-revision' as const }
  }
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
 * A working-tree diff returned for an `All` request whose base adds nothing. `showsWorkingTree`
 * marks it for an explicit base as well as Automatic; only Automatic also claims it fell back, so
 * an explicit base never shows the "no default branch" notice. `automatic` carries what Automatic
 * resolved, and is undefined for an explicit base.
 */
function tagWorkingTreeFallback(
  diff: GitDiffResult,
  automatic: { readonly resolvedBaseRef?: string } | undefined,
) {
  if (!diff.ok) return diff
  const tagged: GitDiffResult = {
    ...diff,
    showsWorkingTree: true,
    ...(automatic === undefined ? {} : { ...automatic, automaticFellBackToWorkingTree: true }),
  }
  return tagged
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

  const base = await resolveAutomaticOrExplicitBase(projectPath, baseRef)
  if (!base.automatic && base.resolved === null) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${base.missingRef}" could not be resolved.`,
    }
    return failure
  }
  if (base.resolved === null || base.resolved === '') {
    const fallback = await getWorkingTreeDiff(projectPath)
    return tagWorkingTreeFallback(fallback, base.automatic ? {} : undefined)
  }

  const resolvedBase = await resolveMergeBaseAgainstHead(
    projectPath,
    base.resolved,
    base.alreadyVerified,
  )
  if (!resolvedBase.ok) {
    const failure: GitDiffResult = {
      ok: false,
      code: 'bad-revision',
      message: `Base ref "${base.resolved}" could not be resolved.`,
    }
    return failure
  }

  if (resolvedBase.mergeBase === null) {
    const workingTree = await getWorkingTreeDiff(projectPath)
    return tagWorkingTreeFallback(
      workingTree,
      base.automatic ? { resolvedBaseRef: base.resolved } : undefined,
    )
  }

  const combined = await getWorkingTreeDiff(projectPath, resolvedBase.mergeBase)
  if (!combined.ok) return combined
  return {
    ...combined,
    ...(base.automatic ? { resolvedBaseRef: base.resolved } : {}),
  } satisfies GitDiffResult
}

/**
 * Combined branch + working-tree stats relative to the local default branch merge-base, computed
 * offline whenever HEAD has diverged from the default ref so Header and Session Summary match
 * Changes `All` without blocking `getGitStatus` on network calls.
 */
export async function readBranchChangesStats(
  projectPath: string,
  branch: string,
  untrackedNumstat: ReadonlyMap<string, LineStats>,
  submodules: readonly string[] = [],
) {
  if (branch === 'unknown') return undefined
  const defaultRef = await resolveLocalDefaultBranchRevision(projectPath)
  if (!defaultRef) return undefined

  const resolvedBase = await resolveMergeBaseAgainstHead(projectPath, defaultRef, true)
  if (!resolvedBase.ok || resolvedBase.mergeBase === null) return undefined

  const numstatResult = await runGit(
    projectPath,
    [
      ...GIT_RAW_PATHS,
      ...submodules,
      'diff',
      '--no-relative',
      ...NUMSTAT_OPTIONS,
      resolvedBase.mergeBase,
      '--',
    ],
    numstatRead(true),
  )
  if (numstatResult.code !== 0) return undefined

  const statsByPath = new Map(parseNumstat(numstatResult.stdout))
  for (const [filePath, stats] of untrackedNumstat) {
    const existing = statsByPath.get(filePath)
    statsByPath.set(
      filePath,
      existing === undefined
        ? stats
        : {
            additions: existing.additions + stats.additions,
            deletions: existing.deletions + stats.deletions,
          },
    )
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
