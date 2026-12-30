import { type SessionId, WorkingPath } from '@shared/types/brand'
import type { GitFileDiff, GitStatusSummary } from '@shared/types/git'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { useEffect, useRef, useState } from 'react'
import { useBackgroundRunStore } from '@/features/chat/state'
import { useSessionDiffRollupStore } from '@/features/git'
import type { HiveSession } from '@/queries/session-hive-contract'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { buildHiveRollupSources, type HiveDiffSource } from '../lib/hive-rollup'

const logger = createRendererLogger('hive-diff-rollup')
const HIVE_TREE_PAGE_LIMIT = 50
const MAX_HIVE_TREE_PAGES = 10

export interface HiveSourceDiffGroup {
  readonly source: HiveDiffSource
  readonly files: readonly GitFileDiff[]
}

export interface HiveDiffRollupState {
  readonly sources: readonly HiveDiffSource[]
  /** Extra groups beyond the primary working path (Worker worktrees and archived-Worker PR/MRs). */
  readonly extraGroups: readonly HiveSourceDiffGroup[]
  /** Real GitStatusSummary per extra Worker worktree for accurate per-file Stage/Unstage/Revert. */
  readonly workerStatusByPath: ReadonlyMap<string, GitStatusSummary>
  /** Primary open/draft Linked change request, if any (for inline threads and target branch). */
  readonly primaryChangeRequest: LinkedChangeRequest | null
  /** Target branch of the primary open/draft Linked change request, prioritized by `All` scope. */
  readonly preferredBaseRef: string | null
  readonly isLoadingExtra: boolean
}

const EMPTY_ROLLUP: HiveDiffRollupState = {
  sources: [],
  extraGroups: [],
  workerStatusByPath: new Map(),
  primaryChangeRequest: null,
  preferredBaseRef: null,
  isLoadingExtra: false,
}

async function fetchAllHiveDescendants(sessionId: SessionId) {
  if (!('listHiveTreeSessionCatalogPage' in api)) return []
  const collected: HiveSession[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_HIVE_TREE_PAGES; page += 1) {
    const response = await api.listHiveTreeSessionCatalogPage(
      sessionId,
      HIVE_TREE_PAGE_LIMIT,
      cursor,
    )
    for (const member of response.members) {
      if (member.id !== sessionId) collected.push(member)
    }
    if (!response.nextCursor) break
    cursor = response.nextCursor
  }
  return collected
}

async function fetchLinkedChangeRequestsForSessions(sessionIds: readonly SessionId[]) {
  const bySessionId = new Map<string, readonly LinkedChangeRequest[]>()
  if (sessionIds.length === 0 || !('listLinkedChangeRequests' in api)) return bySessionId
  const settled = await Promise.all(
    sessionIds.map(async (id) => {
      const links = await api.listLinkedChangeRequests(id).catch(() => [])
      return [String(id), links] as const
    }),
  )
  for (const [id, links] of settled) {
    if (links.length > 0) bySessionId.set(id, links)
  }
  return bySessionId
}

const MAX_REMOTE_PATCH_FETCH = 30

function buildRemoteFileDiff(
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

async function loadExtraSourceGroup(source: HiveDiffSource) {
  if (source.kind === 'local') {
    const targetBase = source.changeRequest?.snapshot?.baseRef ?? ''
    const hasAllDiff = 'getGitAllChangesDiff' in api
    const result = hasAllDiff
      ? await api.getGitAllChangesDiff(source.workingPath, targetBase)
      : await api.getGitDiff(source.workingPath)
    const group: HiveSourceDiffGroup = { source, files: result.ok ? result.files : [] }
    return group
  }
  if (!('readChangeRequest' in api)) {
    const empty: HiveSourceDiffGroup = { source, files: [] }
    return empty
  }
  const url = source.changeRequest.identity.url
  const filesRead = await api
    .readChangeRequest({ url }, { section: 'files', cursor: null })
    .catch(() => null)
  if (filesRead?.section !== 'files' || !filesRead.outcome.ok) {
    const empty: HiveSourceDiffGroup = { source, files: [] }
    return empty
  }
  const rawFiles = filesRead.outcome.value.files
  const files = await Promise.all(
    rawFiles.map(async (file, index) => {
      if (index >= MAX_REMOTE_PATCH_FETCH) return buildRemoteFileDiff(file, null)
      const patchRead = await api
        .readChangeRequest({ url }, { section: 'patch', path: file.path })
        .catch(() => null)
      const rawPatch =
        patchRead?.section === 'patch' && patchRead.outcome.ok
          ? patchRead.outcome.value.patch
          : null
      return buildRemoteFileDiff(file, rawPatch)
    }),
  )
  const group: HiveSourceDiffGroup = { source, files }
  return group
}

const EMPTY_WORKER_STATUSES = {
  statusByPath: new Map<string, GitStatusSummary>(),
  branchByPath: new Map<string, string | null>(),
}

async function fetchWorkerWorktreeStatuses(
  descendants: readonly HiveSession[],
  primaryWorkingPath: WorkingPath | null,
) {
  if (!('getGitStatus' in api)) return EMPTY_WORKER_STATUSES
  const statusByPath = new Map<string, GitStatusSummary>()
  const branchByPath = new Map<string, string | null>()
  const uniquePaths = new Set<WorkingPath>()
  for (const worker of descendants) {
    const raw =
      worker.archived === true ? null : (worker.worktreePath ?? worker.projectPath ?? null)
    if (raw && raw !== primaryWorkingPath) uniquePaths.add(WorkingPath(raw))
  }
  await Promise.all(
    [...uniquePaths].map(async (workerPath) => {
      const status = await api.getGitStatus(workerPath).catch(() => null)
      if (status !== null && !('unavailable' in status)) {
        statusByPath.set(workerPath, status)
        branchByPath.set(workerPath, status.branch === 'unknown' ? null : status.branch)
      }
    }),
  )
  return { statusByPath, branchByPath }
}

async function loadRollupSources(input: {
  readonly sessionId: SessionId
  readonly sessionTitle: string
  readonly workingPath: WorkingPath | null
  readonly currentBranch: string | null
  readonly activeRunIds: ReadonlySet<SessionId>
  readonly loadExtraStatuses: boolean
}) {
  const descendants = await fetchAllHiveDescendants(input.sessionId)
  const allSessionIds = [input.sessionId, ...descendants.map((worker) => worker.id)]
  const [linkedBySession, workerStatuses] = input.loadExtraStatuses
    ? await Promise.all([
        fetchLinkedChangeRequestsForSessions(allSessionIds),
        fetchWorkerWorktreeStatuses(descendants, input.workingPath),
      ])
    : [new Map<string, readonly LinkedChangeRequest[]>(), EMPTY_WORKER_STATUSES]
  const sources = buildHiveRollupSources({
    primarySessionId: input.sessionId,
    primaryTitle: input.sessionTitle,
    primaryWorkingPath: input.workingPath,
    primaryBranch: input.currentBranch,
    descendants,
    linkedChangeRequestsBySessionId: linkedBySession,
    branchByWorkingPath: workerStatuses.branchByPath,
    isSessionRunning: (id) => [...input.activeRunIds].some((activeId) => String(activeId) === id),
  })
  const primaryLocal = sources.find(
    (source): source is Extract<HiveDiffSource, { kind: 'local' }> =>
      source.kind === 'local' && source.isPrimary,
  )
  return {
    sources,
    primaryChangeRequest: primaryLocal?.changeRequest ?? null,
    extraSources: sources.filter((source) => !(source.kind === 'local' && source.isPrimary)),
    workerStatusByPath: workerStatuses.statusByPath,
  }
}

/**
 * Loads Hive Worker worktree diffs and open/draft Linked change requests for the Session's default
 * `All` diff scope, tracks idle-worktree guard state across scopes, and publishes combined counts
 * so Header, Session Summary, and Changes agree.
 */
export function useHiveDiffRollup(input: {
  readonly enabled: boolean
  readonly sessionId: SessionId | null
  readonly sessionTitle: string
  readonly workingPath: WorkingPath | null
  readonly currentBranch: string | null
  readonly primaryFiles: readonly GitFileDiff[]
  readonly refreshToken: number
}) {
  const {
    enabled,
    sessionId,
    sessionTitle,
    workingPath,
    currentBranch,
    primaryFiles,
    refreshToken,
  } = input
  const activeRunIds = useBackgroundRunStore((state) => state.activeRunIds)
  const setRollupCounts = useSessionDiffRollupStore((state) => state.setRollupCounts)
  const [state, setState] = useState<{
    readonly sessionId: SessionId | null
    readonly data: HiveDiffRollupState
  }>({ sessionId: null, data: EMPTY_ROLLUP })
  const requestRef = useRef(0)

  useEffect(() => {
    if (sessionId === null) return
    requestRef.current += 1
    const requestId = requestRef.current
    let cancelled = false

    const isStale = () => cancelled || requestId !== requestRef.current
    const run = async () => {
      try {
        const { sources, primaryChangeRequest, extraSources, workerStatusByPath } =
          await loadRollupSources({
            sessionId,
            sessionTitle,
            workingPath,
            currentBranch,
            activeRunIds,
            loadExtraStatuses: enabled,
          })
        if (isStale()) return
        const preferredBaseRef = primaryChangeRequest?.snapshot?.baseRef ?? null
        setState({
          sessionId,
          data: {
            sources,
            extraGroups: [],
            workerStatusByPath,
            primaryChangeRequest,
            preferredBaseRef,
            isLoadingExtra: enabled && extraSources.length > 0,
          },
        })
        if (!enabled || extraSources.length === 0) return
        const loadedGroups = await Promise.all(extraSources.map(loadExtraSourceGroup))
        if (isStale()) return
        setState({
          sessionId,
          data: {
            sources,
            extraGroups: loadedGroups.filter((group) => group.files.length > 0),
            workerStatusByPath,
            primaryChangeRequest,
            preferredBaseRef,
            isLoadingExtra: false,
          },
        })
      } catch (error) {
        if (!cancelled) logger.warn('Failed to load Hive diff rollup', { error: String(error) })
      }
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [enabled, sessionId, sessionTitle, workingPath, currentBranch, activeRunIds, refreshToken])

  const rollup: HiveDiffRollupState =
    sessionId !== null && state.sessionId === sessionId ? state.data : EMPTY_ROLLUP

  useEffect(() => {
    if (sessionId === null) return
    const key = String(sessionId)
    if (!enabled || rollup.extraGroups.length === 0) {
      setRollupCounts(key, null)
      return
    }
    const allFiles = [...primaryFiles, ...rollup.extraGroups.flatMap((group) => group.files)]
    const additions = allFiles.reduce((sum, file) => sum + file.additions, 0)
    const deletions = allFiles.reduce((sum, file) => sum + file.deletions, 0)
    setRollupCounts(key, { filesChanged: allFiles.length, additions, deletions })
  }, [enabled, sessionId, primaryFiles, rollup.extraGroups, setRollupCounts])

  return rollup
}
