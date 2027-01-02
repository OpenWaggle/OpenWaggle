import { SessionId, WorkingPath } from '@shared/types/brand'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { describe, expect, it } from 'vitest'
import type { HiveSession } from '@/queries/session-hive-contract'
import { applyLiveRunStateToSources, buildHiveRollupSources } from '../hive-rollup'

type LatestRunStatus = NonNullable<HiveSession['latestRun']>['status']

function makeLatestRun(status: LatestRunStatus) {
  return { status, updatedAt: 1 } satisfies NonNullable<HiveSession['latestRun']>
}

function makeWorker(overrides: {
  readonly id: string
  readonly title?: string
  readonly projectPath?: string
  readonly worktreePath?: string
  readonly archived?: boolean
  readonly runStatus?: LatestRunStatus
}) {
  return {
    id: SessionId(overrides.id),
    title: overrides.title ?? `Worker ${overrides.id}`,
    projectPath: overrides.projectPath ?? '/repo',
    ...(overrides.worktreePath === undefined ? {} : { worktreePath: overrides.worktreePath }),
    ...(overrides.archived === undefined ? {} : { archived: overrides.archived }),
    ...(overrides.runStatus === undefined ? {} : { latestRun: makeLatestRun(overrides.runStatus) }),
  } satisfies HiveSession
}

function makeChangeRequest(overrides: {
  readonly sessionId: string
  readonly key: string
  readonly number: number
  readonly headRef: string
  readonly baseRef?: string
  readonly state?: 'open' | 'draft' | 'merged' | 'closed'
  readonly provider?: 'github' | 'gitlab'
}) {
  const provider = overrides.provider ?? 'github'
  return {
    sessionId: SessionId(overrides.sessionId),
    key: overrides.key,
    source: 'branch',
    linkedAt: 1,
    watch: null,
    identity: {
      provider,
      host: provider === 'gitlab' ? 'gitlab.com' : 'github.com',
      owner: 'org',
      repository: 'app',
      number: overrides.number,
      url: `https://${provider}.com/org/app/pull/${String(overrides.number)}`,
    },
    snapshot: {
      title: `Change ${String(overrides.number)}`,
      state: overrides.state ?? 'open',
      headRef: overrides.headRef,
      baseRef: overrides.baseRef ?? 'main',
      checks: null,
      reviewDecision: 'none',
      unresolvedCommentCount: 0,
      updatedAt: 1,
      readAt: 1,
    },
  } satisfies LinkedChangeRequest
}

describe('buildHiveRollupSources', () => {
  it('deduplicates share-parent workers onto the primary worktree and propagates running state', () => {
    const sources = buildHiveRollupSources({
      primarySessionId: SessionId('queen'),
      primaryTitle: 'Queen',
      primaryWorkingPath: WorkingPath('/repo'),
      primaryBranch: 'feat/main',
      descendants: [
        makeWorker({
          id: 'worker-shared',
          title: 'Shared worker',
          projectPath: '/repo',
          runStatus: 'active',
        }),
      ],
      linkedChangeRequestsBySessionId: new Map(),
    })

    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({
      kind: 'local',
      isPrimary: true,
      workingPath: '/repo',
      hasRunningWorker: true,
    })
  })

  it('includes unarchived worker worktrees and flags starting, active, and stopping runs', () => {
    const sources = buildHiveRollupSources({
      primarySessionId: SessionId('queen'),
      primaryTitle: 'Queen',
      primaryWorkingPath: WorkingPath('/repo'),
      primaryBranch: 'main',
      descendants: [
        makeWorker({
          id: 'w-1',
          title: 'Auth worker',
          worktreePath: '/wt/w-1',
          runStatus: 'starting',
        }),
        makeWorker({
          id: 'w-2',
          title: 'Done worker',
          worktreePath: '/wt/w-2',
          runStatus: 'completed',
        }),
        makeWorker({
          id: 'w-archived',
          title: 'Archived worker',
          worktreePath: '/wt/w-archived',
          archived: true,
        }),
      ],
      linkedChangeRequestsBySessionId: new Map(),
    })

    expect(sources.map((source) => source.label)).toEqual(['Queen', 'Auth worker', 'Done worker'])
    expect(sources[1]).toMatchObject({ kind: 'local', hasRunningWorker: true })
    expect(sources[2]).toMatchObject({ kind: 'local', hasRunningWorker: false })
  })

  it('rolls up open/draft CRs from archived workers, excludes merged/closed CRs, and deduplicates matching worktrees', () => {
    const openOnWorkerBranch = makeChangeRequest({
      sessionId: 'w-1',
      key: 'gh:10',
      number: 10,
      headRef: 'feat/w1',
      state: 'open',
    })
    const draftFromArchived = makeChangeRequest({
      sessionId: 'w-archived',
      key: 'gl:22',
      number: 22,
      headRef: 'feat/archived',
      state: 'draft',
      provider: 'gitlab',
    })
    const mergedCr = makeChangeRequest({
      sessionId: 'w-1',
      key: 'gh:11',
      number: 11,
      headRef: 'feat/merged',
      state: 'merged',
    })
    const closedCr = makeChangeRequest({
      sessionId: 'w-archived',
      key: 'gh:12',
      number: 12,
      headRef: 'feat/closed',
      state: 'closed',
    })

    const sources = buildHiveRollupSources({
      primarySessionId: SessionId('queen'),
      primaryTitle: 'Queen',
      primaryWorkingPath: WorkingPath('/repo'),
      primaryBranch: 'main',
      descendants: [
        makeWorker({ id: 'w-1', title: 'Active worker', worktreePath: '/wt/w-1' }),
        makeWorker({
          id: 'w-archived',
          title: 'Archived worker',
          worktreePath: '/wt/w-archived',
          archived: true,
        }),
      ],
      linkedChangeRequestsBySessionId: new Map([
        ['w-1', [openOnWorkerBranch, mergedCr]],
        ['w-archived', [draftFromArchived, closedCr]],
      ]),
      branchByWorkingPath: new Map([['/wt/w-1', 'feat/w1']]),
    })

    expect(sources).toHaveLength(3)
    // Worker worktree on open CR headRef is unified into one local source carrying the CR.
    expect(sources[1]).toMatchObject({
      kind: 'local',
      workingPath: '/wt/w-1',
      changeRequest: openOnWorkerBranch,
    })
    // Archived worker's draft MR still surfaces as a remote CR source; merged & closed are dropped.
    expect(sources[2]).toMatchObject({
      kind: 'remote-cr',
      label: 'MR #22 · Change 22',
      changeRequest: draftFromArchived,
    })
  })
})

describe('applyLiveRunStateToSources', () => {
  const workers = [
    makeWorker({ id: 'w-1', title: 'Auth worker', worktreePath: '/wt/w-1', runStatus: 'active' }),
    makeWorker({
      id: 'w-2',
      title: 'Done worker',
      worktreePath: '/wt/w-2',
      runStatus: 'completed',
    }),
  ]
  const sources = buildHiveRollupSources({
    primarySessionId: SessionId('queen'),
    primaryTitle: 'Queen',
    primaryWorkingPath: WorkingPath('/repo'),
    primaryBranch: 'main',
    descendants: workers,
    linkedChangeRequestsBySessionId: new Map(),
  })

  function runningByLabel(active: readonly string[]) {
    const live = applyLiveRunStateToSources(
      sources,
      workers,
      SessionId('queen'),
      new Set(active.map((id) => SessionId(id))),
    )
    return Object.fromEntries(
      live.map((source) => [
        source.kind === 'local' ? source.label : 'remote',
        source.kind === 'local' && source.hasRunningWorker,
      ]),
    )
  }

  it('flags a worker whose run started after the rollup loaded', () => {
    expect(runningByLabel(['w-1', 'w-2'])).toEqual({
      Queen: false,
      'Auth worker': true,
      'Done worker': true,
    })
  })

  it('clears a worker whose run settled after the rollup loaded with it running', () => {
    expect(runningByLabel([])).toEqual({ Queen: false, 'Auth worker': false, 'Done worker': false })
  })

  it('follows the Queen run and reuses unchanged sources', () => {
    const live = applyLiveRunStateToSources(
      sources,
      workers,
      SessionId('queen'),
      new Set([SessionId('queen'), SessionId('w-1')]),
    )

    expect(live[0]).toMatchObject({ label: 'Queen', hasRunningWorker: true })
    expect(live[1]).toBe(sources[1])
  })
})
