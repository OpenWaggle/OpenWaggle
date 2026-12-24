import type { LocalSessionCommandResult } from '@shared/types/local-session-protocol'
import { fromAny } from '@total-typescript/shoehorn'

/** Fixtures of the waggle CLI integration test: one finished group of two Attempts. */
export const GROUP = 'group-1'
const MEMBER = {
  id: 'member-0',
  groupId: GROUP,
  sessionId: 'session-0',
  title: 'Attempt 1',
  model: 'anthropic/claude-sonnet-5-5',
  thinkingLevel: 'medium',
  index: 0,
  state: 'done',
  workspace: 'worktree',
  diff: { additions: 3, deletions: 1, files: 2 },
  startedAt: 1,
  durationMs: 10,
  costUsd: null,
  replyExcerpt: 'Done.',
  role: 'attempt',
} as const
export const SUMMARY = {
  id: GROUP,
  title: 'Fix the bug',
  promptExcerpt: 'Fix the bug',
  projectPath: '/projects/app',
  baseRef: 'main',
  baseCommit: 'b'.repeat(40),
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
  status: 'done',
  createdAt: 1,
  updatedAt: 2,
  members: [MEMBER, { ...MEMBER, id: 'member-1', sessionId: 'session-1', index: 1 }],
} as const

export function respond(operation: string, outcome: object) {
  return fromAny<LocalSessionCommandResult, unknown>({
    contract: 'parallel-waggle-v1',
    response: { contractVersion: 1, requestId: 'request-1', operation, outcome },
  })
}

export const GROUP_OUTCOME = {
  effect: 'group',
  group: SUMMARY,
  settled: true,
  timedOut: false,
  replies: [{ sessionId: 'session-0', reply: 'Fixed it in two files.', truncated: false }],
} as const
