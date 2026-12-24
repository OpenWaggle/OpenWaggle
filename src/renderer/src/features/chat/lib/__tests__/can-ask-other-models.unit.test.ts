import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import type {
  ParallelWaggleAttemptMember,
  ParallelWaggleFusionMember,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import { describe, expect, it } from 'vitest'
import { canAskOtherModels } from '../can-ask-other-models'

const OPUS = SupportedModelId('anthropic/claude-opus-4')

function member(id: string, index: number) {
  return {
    id: ParallelWaggleMemberId(id),
    groupId: ParallelWaggleGroupId('group-1'),
    sessionId: SessionId(`session-${id}`),
    title: `Member ${id}`,
    model: OPUS,
    thinkingLevel: 'medium',
    index,
    state: 'done',
    workspace: 'worktree',
    diff: null,
    startedAt: 1,
    durationMs: null,
    costUsd: null,
    replyExcerpt: null,
  } as const
}

function group(...members: ParallelWaggleGroupSummary['members']) {
  return {
    id: ParallelWaggleGroupId('group-1'),
    title: 'A group',
    promptExcerpt: 'A prompt.',
    projectPath: '/tmp/project',
    baseRef: 'main',
    baseCommit: 'abc1234',
    workspace: 'separate-worktrees',
    autoFuse: false,
    fusionModel: null,
    fusionThinkingLevel: 'medium',
    status: 'done',
    createdAt: 1,
    updatedAt: 2,
    members,
  } satisfies ParallelWaggleGroupSummary
}

const attempt = (id: string, index: number) =>
  ({ ...member(id, index), role: 'attempt' }) satisfies ParallelWaggleAttemptMember
const fusion = (id: string) =>
  ({
    ...member(id, 0),
    role: 'fusion',
    fusion: { mode: 'answers', sourceMemberIds: [] },
  }) satisfies ParallelWaggleFusionMember

describe('canAskOtherModels', () => {
  const root = { id: SessionId('s-root'), archived: false }

  it('offers a root Session, and a Queen, which is a root of its Hive', () => {
    expect(canAskOtherModels(root, [], [])).toBe(true)
    expect(
      canAskOtherModels(
        { ...root, lineage: { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 } },
        [],
        [],
      ),
    ).toBe(true)
    expect(
      canAskOtherModels(
        {
          ...root,
          lineage: { role: 'independent', directWorkerCount: 0, activeDirectWorkerCount: 0 },
        },
        [],
        [],
      ),
    ).toBe(true)
  })

  it('hides it on a Hive Worker, an archived Session and a Session the store does not know', () => {
    expect(
      canAskOtherModels(
        { ...root, lineage: { role: 'worker', directWorkerCount: 0, activeDirectWorkerCount: 0 } },
        [],
        [],
      ),
    ).toBe(false)
    expect(canAskOtherModels({ ...root, archived: true }, [], [])).toBe(false)
    expect(canAskOtherModels(undefined, [], [])).toBe(false)
  })

  it('hides it on an Attempt, and on a Fusion, of an active group', () => {
    const active = group(attempt('a1', 0), attempt('a2', 1), fusion('f1'))
    for (const candidate of active.members) {
      expect(canAskOtherModels({ id: candidate.sessionId }, [active], [])).toBe(false)
    }
    expect(canAskOtherModels(root, [active], [])).toBe(true)
  })

  it('hides it on a Session a group keeps as history, which no active group lists', () => {
    // Kept, detached, or in an archived or ended group: the Host's member row still holds it.
    expect(canAskOtherModels(root, [], [String(root.id)])).toBe(false)
    expect(canAskOtherModels(root, [], ['someone-else'])).toBe(true)
  })
})
