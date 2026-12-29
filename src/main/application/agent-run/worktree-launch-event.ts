import {
  WORKTREE_CREATED_CUSTOM_EVENT,
  type WorktreeLaunchProgress,
} from '@shared/types/background-run'
import type { DurableAgentLoopEvent } from './agent-loop-events'

function buildCreatedEvent(input: {
  readonly createdAt: number
  readonly durationMs: number
  readonly details: readonly string[]
  readonly worktreePath?: string
  readonly branch?: string
  readonly baseRef?: string
  readonly setupAction?: WorktreeLaunchProgress['setupAction']
}) {
  return {
    type: 'custom',
    name: WORKTREE_CREATED_CUSTOM_EVENT,
    timestamp: input.createdAt,
    value: {
      stage: 'starting-task',
      status: 'complete',
      ...(input.durationMs > 0 ? { durationMs: input.durationMs } : {}),
      details: [...input.details],
      ...(input.worktreePath ? { worktreePath: input.worktreePath } : {}),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.baseRef ? { baseRef: input.baseRef } : {}),
      ...(input.setupAction ? { setupAction: input.setupAction } : {}),
    },
  } satisfies DurableAgentLoopEvent
}

/** Collect first-send launch progress and expose the compact event persisted with the completed turn. */
export function createWorktreeLaunchEventCollector() {
  const details: string[] = []
  const detailSet = new Set<string>()
  let createdEvent: DurableAgentLoopEvent | null = null
  let firstProgressAt: number | null = null
  let createdAt: number | null = null
  let worktreePath: string | undefined
  let branch: string | undefined
  let baseRef: string | undefined
  let setupAction: WorktreeLaunchProgress['setupAction']

  return {
    record(progress: WorktreeLaunchProgress) {
      const now = Date.now()
      firstProgressAt ??= now
      for (const detail of progress.details) {
        if (detailSet.has(detail)) continue
        detailSet.add(detail)
        details.push(detail)
      }
      worktreePath = progress.worktreePath ?? worktreePath
      branch = progress.branch ?? branch
      baseRef = progress.baseRef ?? baseRef
      setupAction = progress.setupAction ?? setupAction
      if (progress.stage === 'worktree-created') createdAt ??= now
      if (createdAt === null) return

      createdEvent = buildCreatedEvent({
        createdAt,
        durationMs: Math.max(0, now - firstProgressAt),
        details,
        ...(worktreePath ? { worktreePath } : {}),
        ...(branch ? { branch } : {}),
        ...(baseRef ? { baseRef } : {}),
        ...(setupAction ? { setupAction } : {}),
      })
    },
    createdEvent() {
      return createdEvent
    },
  }
}
