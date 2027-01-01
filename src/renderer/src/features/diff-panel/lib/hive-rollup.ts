import { type SessionId, WorkingPath } from '@shared/types/brand'
import type { GitFileDiff } from '@shared/types/git'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { isSameWorkingTree } from '@shared/utils/worktree'
import type { HiveSession } from '@/queries/session-hive-contract'

export interface HiveLocalDiffSource {
  readonly id: string
  readonly kind: 'local'
  readonly label: string
  readonly workingPath: WorkingPath
  readonly branch: string | null
  readonly isPrimary: boolean
  /** True when any active Run is executing on this worktree; disables local staging/revert. */
  readonly hasRunningWorker: boolean
  /** Matched open/draft Linked change request when this worktree is on its head branch. */
  readonly changeRequest: LinkedChangeRequest | null
}

export interface HiveRemoteChangeRequestSource {
  readonly id: string
  readonly kind: 'remote-cr'
  readonly label: string
  readonly changeRequest: LinkedChangeRequest
}

export type HiveDiffSource = HiveLocalDiffSource | HiveRemoteChangeRequestSource

export interface BuildHiveRollupSourcesInput {
  readonly primarySessionId: SessionId | null
  readonly primaryTitle: string
  readonly primaryWorkingPath: WorkingPath | null
  readonly primaryBranch: string | null
  readonly descendants: readonly HiveSession[]
  /** Linked change requests keyed by Session id across the primary Session and all descendants. */
  readonly linkedChangeRequestsBySessionId: ReadonlyMap<string, readonly LinkedChangeRequest[]>
  /** Optional branch name known per canonical worktree path (for matching open CR headRef). */
  readonly branchByWorkingPath?: ReadonlyMap<string, string | null>
  /** Optional running status override per Session id. */
  readonly isSessionRunning?: (sessionId: string) => boolean
}

interface MutableLocalSource {
  readonly id: string
  readonly label: string
  readonly workingPath: WorkingPath
  readonly branch: string | null
  readonly isPrimary: boolean
  hasRunningWorker: boolean
  changeRequest: LinkedChangeRequest | null
}

function isOpenOrDraftChangeRequest(link: LinkedChangeRequest) {
  const state = link.snapshot?.state
  return state !== 'merged' && state !== 'closed'
}

function isSessionActiveRun(
  session: Pick<HiveSession, 'id' | 'latestRun'>,
  override?: (sessionId: string) => boolean,
) {
  if (override?.(String(session.id)) === true) return true
  const status = session.latestRun?.status
  return status === 'starting' || status === 'active' || status === 'stopping'
}

function canonicalWorkingPath(session: HiveSession) {
  const raw = session.worktreePath ?? session.projectPath ?? null
  return raw ? WorkingPath(raw) : null
}

function changeRequestLabel(link: LinkedChangeRequest) {
  const noun = link.identity.provider === 'gitlab' ? 'MR' : 'PR'
  const num = link.identity.number
  const title = link.snapshot?.title
  if (num !== null && title) return `${noun} #${String(num)} · ${title}`
  if (num !== null) return `${noun} #${String(num)}`
  return title ?? link.identity.url
}

function collectOpenChangeRequests(
  bySessionId: ReadonlyMap<string, readonly LinkedChangeRequest[]>,
) {
  const openByKey = new Map<string, LinkedChangeRequest>()
  for (const links of bySessionId.values()) {
    for (const link of links) {
      if (isOpenOrDraftChangeRequest(link) && !openByKey.has(link.key)) {
        openByKey.set(link.key, link)
      }
    }
  }
  return [...openByKey.values()]
}

function findMatchingOpenChangeRequest(
  branch: string | null,
  openChangeRequests: readonly LinkedChangeRequest[],
  claimedKeys: ReadonlySet<string>,
) {
  if (!branch) return null
  return (
    openChangeRequests.find(
      (link) => !claimedKeys.has(link.key) && link.snapshot?.headRef === branch,
    ) ?? null
  )
}

function openLinksFor(
  bySessionId: ReadonlyMap<string, readonly LinkedChangeRequest[]>,
  sessionId: string | null,
) {
  if (sessionId === null) return []
  return (bySessionId.get(sessionId) ?? []).filter(isOpenOrDraftChangeRequest)
}

function buildPrimaryLocalSource(
  input: BuildHiveRollupSourcesInput,
  openChangeRequests: readonly LinkedChangeRequest[],
  claimedCrKeys: Set<string>,
) {
  if (input.primaryWorkingPath === null) return null
  const primaryLinks = openLinksFor(
    input.linkedChangeRequestsBySessionId,
    input.primarySessionId ? String(input.primarySessionId) : null,
  )
  const matchedCr =
    findMatchingOpenChangeRequest(input.primaryBranch, primaryLinks, claimedCrKeys) ??
    findMatchingOpenChangeRequest(input.primaryBranch, openChangeRequests, claimedCrKeys) ??
    primaryLinks[0] ??
    null
  if (matchedCr !== null) claimedCrKeys.add(matchedCr.key)
  const primaryRunning =
    input.primarySessionId !== null &&
    input.isSessionRunning?.(String(input.primarySessionId)) === true
  const source: MutableLocalSource = {
    id: `local:${input.primaryWorkingPath}`,
    label: input.primaryTitle || 'Current session',
    workingPath: input.primaryWorkingPath,
    branch: input.primaryBranch,
    isPrimary: true,
    hasRunningWorker: primaryRunning,
    changeRequest: matchedCr,
  }
  return source
}

function matchWorkerChangeRequest(
  branch: string | null,
  workerLinks: readonly LinkedChangeRequest[],
  openChangeRequests: readonly LinkedChangeRequest[],
  claimedCrKeys: Set<string>,
) {
  const byBranch =
    findMatchingOpenChangeRequest(branch, workerLinks, claimedCrKeys) ??
    findMatchingOpenChangeRequest(branch, openChangeRequests, claimedCrKeys)
  if (byBranch !== null) return byBranch
  const single = workerLinks.length === 1 ? workerLinks[0] : undefined
  return single !== undefined && !claimedCrKeys.has(single.key) ? single : null
}

function mergeDescendantWorker(
  worker: HiveSession,
  input: BuildHiveRollupSourcesInput,
  openChangeRequests: readonly LinkedChangeRequest[],
  claimedCrKeys: Set<string>,
  localSources: MutableLocalSource[],
) {
  if (worker.archived === true) return
  const workerPath = canonicalWorkingPath(worker)
  if (workerPath === null) return
  const running = isSessionActiveRun(worker, input.isSessionRunning)
  const existing = localSources.find((source) => isSameWorkingTree(source.workingPath, workerPath))
  if (existing !== undefined) {
    if (running) existing.hasRunningWorker = true
    return
  }
  const branch = input.branchByWorkingPath?.get(workerPath) ?? null
  const workerLinks = openLinksFor(input.linkedChangeRequestsBySessionId, String(worker.id))
  const matchedCr = matchWorkerChangeRequest(branch, workerLinks, openChangeRequests, claimedCrKeys)
  if (matchedCr !== null) claimedCrKeys.add(matchedCr.key)
  localSources.push({
    id: `local:${workerPath}`,
    label: worker.title || 'Worker',
    workingPath: workerPath,
    branch,
    isPrimary: false,
    hasRunningWorker: running,
    changeRequest: matchedCr,
  })
}

/**
 * Build the deduplicated list of local worktree and pushed Change request sources for a Session's
 * default `All` diff scope.
 */
export function buildHiveRollupSources(input: BuildHiveRollupSourcesInput) {
  const openChangeRequests = collectOpenChangeRequests(input.linkedChangeRequestsBySessionId)
  const claimedCrKeys = new Set<string>()
  const localSources: MutableLocalSource[] = []

  const primary = buildPrimaryLocalSource(input, openChangeRequests, claimedCrKeys)
  if (primary !== null) localSources.push(primary)

  for (const worker of input.descendants) {
    mergeDescendantWorker(worker, input, openChangeRequests, claimedCrKeys, localSources)
  }

  const sources: HiveDiffSource[] = localSources.map((source) => ({ ...source, kind: 'local' }))
  for (const link of openChangeRequests) {
    if (claimedCrKeys.has(link.key)) continue
    sources.push({
      id: `cr:${link.key}`,
      kind: 'remote-cr',
      label: changeRequestLabel(link),
      changeRequest: link,
    })
  }
  return sources
}

/**
 * Project live `activeRunIds` onto cached Hive rollup sources so running-worker guards stay
 * reactive without re-running Git / PR network fetches on every unrelated session run event.
 */
export function applyLiveRunStateToSources(
  sources: readonly HiveDiffSource[],
  descendants: readonly HiveSession[],
  sessionId: SessionId | null,
  activeRunIds: ReadonlySet<SessionId>,
) {
  const runningPaths: WorkingPath[] = []
  for (const worker of descendants) {
    if (worker.archived === true || !activeRunIds.has(worker.id)) continue
    const raw = worker.worktreePath ?? worker.projectPath ?? null
    if (raw) runningPaths.push(WorkingPath(raw))
  }
  const primaryActive = sessionId !== null && activeRunIds.has(sessionId)
  return sources.map((source) => {
    if (source.kind !== 'local') return source
    const liveRunning =
      (source.isPrimary && primaryActive) ||
      runningPaths.some((path) => isSameWorkingTree(path, source.workingPath))
    return liveRunning === source.hasRunningWorker
      ? source
      : { ...source, hasRunningWorker: liveRunning }
  })
}

export function buildRemoteFileDiff(
  file: {
    readonly path: string
    readonly previousPath: string | null
    readonly change: string
    readonly additions: number
    readonly deletions: number
  },
  rawPatch: string | null,
) {
  const from = file.previousPath ?? file.path
  const header = [`diff --git a/${from} b/${file.path}`]
  if (file.change === 'added') header.push('new file mode 100644')
  if (file.change === 'deleted') header.push('deleted file mode 100644')
  const trimmed = rawPatch?.trim() ?? ''
  const diff = trimmed.startsWith('diff --git ')
    ? `${trimmed}\n`
    : trimmed.length > 0
      ? `${header.join('\n')}\n--- a/${from}\n+++ b/${file.path}\n${trimmed}\n`
      : `${header.join('\n')}\n`
  return {
    path: file.path,
    diff,
    additions: file.additions,
    deletions: file.deletions,
  } satisfies GitFileDiff
}
