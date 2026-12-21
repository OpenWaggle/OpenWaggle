import { safeDecodeUnknown } from '@shared/schema'
import type { JsonObject } from '@shared/types/json'

export const MODEL = 'anthropic/claude-sonnet-4-5'
export const OTHER_MODEL = 'openai/gpt-5.4'

export function lineupModels() {
  return [
    { model: MODEL, thinkingLevel: 'high', attempts: 2 },
    { model: OTHER_MODEL, thinkingLevel: 'medium', attempts: 1 },
  ]
}

export function accepts(schema: Parameters<typeof safeDecodeUnknown>[0], value: unknown) {
  return safeDecodeUnknown(schema, value).success
}

export function memberBase(id: string, role: 'attempt' | 'fusion', index: number) {
  return {
    id,
    groupId: 'group-1',
    sessionId: `session-${id}`,
    title: 'Add the thing',
    role,
    model: MODEL,
    thinkingLevel: 'high',
    index,
    state: 'done',
    workspace: 'worktree',
    diff: { additions: 12, deletions: 3, files: 2 },
    startedAt: 1000,
    durationMs: 61_000,
    costUsd: 0.42,
    replyExcerpt: 'I added the thing.',
  }
}

export function group() {
  return {
    id: 'group-1',
    title: 'Add the thing',
    promptExcerpt: 'Add the thing to the page.',
    projectPath: '/work/project',
    baseRef: 'main',
    baseCommit: 'abc123',
    workspace: 'separate-worktrees',
    autoFuse: true,
    fusionModel: OTHER_MODEL,
    fusionThinkingLevel: 'medium',
    status: 'done',
    createdAt: 1000,
    updatedAt: 2000,
    members: [
      {
        ...memberBase('fusion-1', 'fusion', 0),
        fusion: { mode: 'code', sourceMemberIds: ['attempt-1', 'attempt-2'] },
      },
      memberBase('attempt-1', 'attempt', 0),
      memberBase('attempt-2', 'attempt', 1),
    ],
  }
}

export function createCommand(overrides: JsonObject = {}) {
  return {
    idempotencyKey: 'key-1',
    projectPath: '/work/project',
    prompt: { text: 'Add the thing.', attachments: [] },
    models: lineupModels(),
    ...overrides,
  }
}
