import { SessionId } from '@shared/types/brand'
import type { SessionLatestRunSummary } from '@shared/types/session'
import type { SessionStatus } from '@shared/types/session-status'
import { describe, expect, it } from 'vitest'
import type { HiveSession } from '@/queries/session-hive-contract'
import { isHiveMemberRunning, selectHiveRunningWorkers } from '../hive-running-filter'

function member(
  id: string,
  parent: string,
  run?: SessionLatestRunSummary['status'],
  extra: Partial<HiveSession> = {},
) {
  const session: HiveSession = {
    id: SessionId(id),
    title: id,
    projectPath: '/project',
    lineage: {
      role: 'worker',
      parentSessionId: SessionId(parent),
      directWorkerCount: 0,
      activeDirectWorkerCount: 0,
    },
    ...(run === undefined ? {} : { latestRun: { status: run, updatedAt: 1 } }),
    ...extra,
  }
  return session
}

const queen: HiveSession = {
  id: SessionId('queen'),
  title: 'queen',
  projectPath: '/project',
  lineage: { role: 'queen', directWorkerCount: 3, activeDirectWorkerCount: 1 },
}

/**
 * queen → a (idle), b (Host: active), c (live Done over a stale Host read), d (Host: starting),
 * e (archived, parked on a question); a → a1 (live: working), a2 (Host: completed);
 * a1 → a1x (live: connecting).
 */
const members = [
  member('a', 'queen', 'completed'),
  member('b', 'queen', 'active'),
  member('c', 'queen', 'active'),
  member('d', 'queen', 'starting'),
  member('e', 'queen', 'active', { archived: true }),
  member('a1', 'a'),
  member('a2', 'a', 'completed'),
  member('a1x', 'a1'),
]

const live: Readonly<Record<string, SessionStatus>> = {
  a1: 'working',
  a1x: 'connecting',
  c: 'completed',
  e: 'awaiting-input',
}

function select(scopeId: string) {
  const selection = selectHiveRunningWorkers({
    root: queen,
    members,
    scopeId,
    statusOf: (id) => live[id],
  })
  return {
    running: [...selection.runningIds].toSorted(),
    context: [...selection.contextIds].toSorted(),
    members: selection.members.map((session) => String(session.id)),
  }
}

describe('isHiveMemberRunning', () => {
  it.each([
    ['working', undefined, true],
    ['connecting', undefined, true],
    // A Run parked on a question or approval is still a Run the Host holds (ADR 0065).
    ['awaiting-input', undefined, true],
    ['waggle-running', undefined, true],
    // The live status wins over a Host read taken before the Run ended.
    ['completed', 'active', false],
    ['error', 'active', false],
    [undefined, 'starting', true],
    [undefined, 'active', true],
    [undefined, 'stopping', true],
    [undefined, 'completed', false],
    [undefined, 'interrupted', false],
    [undefined, undefined, false],
  ] satisfies readonly [
    SessionStatus | undefined,
    SessionLatestRunSummary['status'] | undefined,
    boolean,
  ][])('live %s, Host %s: running %s', (liveStatus, run, expected) => {
    expect(isHiveMemberRunning(member('w', 'queen', run), liveStatus)).toBe(expected)
  })
})

describe('selectHiveRunningWorkers', () => {
  it('lists every Running Worker of the Hive for the Queen, with greyed parents between', () => {
    expect(select('queen')).toEqual({
      running: ['a1', 'a1x', 'b', 'd', 'e'],
      context: ['a'],
      // In the pages' order, which the tree sorts by creation.
      members: ['a', 'b', 'd', 'e', 'a1', 'a1x'],
    })
  })

  it.each([
    // A Worker parent's header counts only the Workers below it.
    ['a', { running: ['a1', 'a1x'], context: ['a'] }],
    // A running parent is context for its own header: a Session is not its own Worker.
    ['a1', { running: ['a1x'], context: ['a', 'a1'] }],
    ['b', { running: [], context: [] }],
  ])('lists only the Running Workers below %s', (scopeId, expected) => {
    expect(select(scopeId)).toMatchObject(expected)
  })

  it('keeps a running Worker whose parent is not loaded, with no path to grey', () => {
    const orphan = member('orphan', 'unloaded', 'active')
    for (const scopeId of ['queen', 'unloaded']) {
      const selection = selectHiveRunningWorkers({
        root: queen,
        members: [orphan],
        scopeId,
        statusOf: () => undefined,
      })
      expect([...selection.runningIds]).toEqual(['orphan'])
      expect(selection.contextIds.size).toBe(0)
    }
  })
})
