/** The source Session, the command and the world of the Ask other models tests. */
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { AskOtherModelsCommand } from '@shared/types/parallel-waggle'
import type { ParallelWaggleAskSource } from '../../../domain/parallel-waggle/parallel-waggle-ask-source'
import { MODEL_A, MODEL_B, PROJECT, World } from './parallel-waggle.test-support'

export const ASK_CHECKPOINT = 'c'.repeat(40)
export const ASK_SOURCE = SessionId('source-1')

/** What the source Session reads as: a project Session idle after its first turn. */
export function askSource(overrides: Partial<ParallelWaggleAskSource> = {}) {
  return {
    sessionId: ASK_SOURCE,
    title: 'Fix the bug',
    projectPath: PROJECT,
    workspace: 'worktree',
    model: SupportedModelId(MODEL_A),
    thinkingLevel: 'high',
    archived: false,
    worker: false,
    runActive: false,
    message: { nodeId: 'node-2', text: 'Fix the login bug', hasAttachments: false },
    messageMissing: false,
    checkpointCommit: ASK_CHECKPOINT,
    ...overrides,
  } satisfies ParallelWaggleAskSource
}

export function askCommand(overrides: Partial<AskOtherModelsCommand> = {}) {
  return {
    idempotencyKey: 'ask-1',
    sessionId: ASK_SOURCE,
    models: [{ model: SupportedModelId(MODEL_B), thinkingLevel: 'medium', attempts: 2 }],
    ...overrides,
  } satisfies AskOtherModelsCommand
}

export function askWorld(source: ParallelWaggleAskSource) {
  const world = new World()
  world.ask.sources.set(source.sessionId, source)
  return world
}
