import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import type { HiveDelegationState } from '@/queries/session-hive-contract'
import { hiveHomeQueenId, workerAttentionByQueen } from '../worker-attention'

function worker(
  id: string,
  delegationState: HiveDelegationState,
  extra: {
    readonly archived?: boolean
    readonly historical?: boolean
    readonly parent?: string
    readonly parentWillAct?: boolean
  } = {},
) {
  return {
    id: SessionId(id),
    title: id,
    projectPath: '/project',
    createdAt: 1,
    updatedAt: 1,
    ...(extra.archived === undefined ? {} : { archived: extra.archived }),
    lineage: {
      role: 'worker',
      parentSessionId: SessionId(extra.parent ?? 'parent'),
      hiveRootSessionId: SessionId('queen'),
      ...(extra.parentWillAct === undefined ? {} : { parentWillAct: extra.parentWillAct }),
      directWorkerCount: 0,
      activeDirectWorkerCount: 0,
      delegationState,
      ...(extra.historical === undefined ? {} : { historical: extra.historical }),
    },
  } satisfies SessionSummary
}

function queen(
  id: string,
  attention: { readonly needYou: readonly string[]; readonly waiting: readonly string[] },
  extra: { readonly archived?: boolean } = {},
) {
  return {
    id: SessionId(id),
    title: id,
    projectPath: '/project',
    createdAt: 1,
    updatedAt: 1,
    ...(extra.archived === undefined ? {} : { archived: extra.archived }),
    lineage: {
      role: 'queen',
      directWorkerCount: 3,
      activeDirectWorkerCount: 3,
      workerAttention: {
        needYouSessionIds: attention.needYou.map(SessionId),
        waitingSessionIds: attention.waiting.map(SessionId),
      },
    },
  } satisfies SessionSummary
}

describe('workerAttentionByQueen', () => {
  it('counts the Workers the Host reports on each Queen, keyed by the Queen', () => {
    const counts = workerAttentionByQueen(
      [
        queen('queen', { needYou: ['parked', 'stuck'], waiting: ['review'] }),
        queen('quiet', { needYou: [], waiting: [] }),
        worker('loaded-worker', 'needs_attention'),
      ],
      new Set(),
    )
    // A Worker the window happens to hold adds nothing: the Host already counted it.
    expect([...counts]).toEqual([['queen', { needYou: 2, waiting: 1 }]])
  })

  it('leaves out a pinned Worker, whose own row shows it, and an archived Queen', () => {
    const counts = workerAttentionByQueen(
      [
        queen('queen', { needYou: ['pinned', 'hidden'], waiting: ['pinned-waiting'] }),
        queen('archived', { needYou: ['other'], waiting: [] }, { archived: true }),
      ],
      new Set(['pinned', 'pinned-waiting']),
    )
    expect([...counts]).toEqual([['queen', { needYou: 1, waiting: 0 }]])
  })
})

describe('hiveHomeQueenId', () => {
  it('names the Hive root of an open Spawn-lineage Worker', () => {
    expect(hiveHomeQueenId(worker('open', 'working'))).toBe('queen')
  })

  it('gives no Hive home to a legacy Worker, a non-Worker or no Session', () => {
    expect(hiveHomeQueenId(worker('legacy', 'working', { historical: true }))).toBeNull()
    expect(
      hiveHomeQueenId({
        id: SessionId('solo'),
        title: 'solo',
        projectPath: '/project',
        createdAt: 1,
        updatedAt: 1,
      }),
    ).toBeNull()
    expect(hiveHomeQueenId(undefined)).toBeNull()
  })
})
