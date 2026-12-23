import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import {
  SESSION_TITLE_MAX_LENGTH,
  SESSION_TITLE_MIN_LENGTH,
  SESSION_TITLE_NON_BLANK_PATTERN,
} from '@shared/session-title'
import { SESSION_QUERY_MAX_WAIT_MS } from '@shared/types/session-query'
import { Type } from 'typebox'
import { sessionsToolProjectPath } from './sessions-tool-catalog-parameters'

const groupId = Type.String({ minLength: 1, description: 'A Parallel Waggle group id.' })

const waggleTitle = Type.String({
  minLength: SESSION_TITLE_MIN_LENGTH,
  maxLength: SESSION_TITLE_MAX_LENGTH,
  pattern: SESSION_TITLE_NON_BLANK_PATTERN,
})

const model = Type.Object({
  model: Type.String({ minLength: 1, description: 'provider/model, such as openai/gpt-5.4.' }),
  thinking: Type.Optional(
    Type.String({ description: 'Thinking level; the default when left out.' }),
  ),
  attempts: Type.Optional(
    Type.Integer({
      minimum: MIN_ATTEMPTS_PER_MODEL,
      maximum: MAX_ATTEMPTS_PER_MODEL,
      description: 'How many Attempts this model runs (default 1).',
    }),
  ),
})

const fusion = Type.Object(
  {
    autoFuse: Type.Boolean(),
    fusionModel: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    fusionThinkingLevel: Type.String(),
  },
  { description: 'Start a Fusion by itself once every Attempt is done; it needs fusionModel.' },
)

/**
 * The Parallel Waggle actions of the hive tool (v1.1, ADR 0105), one per operation of the shared
 * contract. They return at once and start no Run of this Session's: Attempts are peer root
 * Sessions, nothing links them to the caller and nothing wakes it when they settle, so it polls
 * `waggle_read` or bounds a `waggle_wait`.
 */
export const sessionsToolWaggleParameters = [
  Type.Object({
    action: Type.Literal('waggle_run'),
    prompt: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          'The message every model gets. Left out with fromSession: the message fromSession points at.',
      }),
    ),
    projectPath: sessionsToolProjectPath,
    models: Type.Optional(Type.Array(model, { minItems: 1, maxItems: MAX_ATTEMPTS_PER_GROUP })),
    lineup: Type.Optional(
      Type.String({ minLength: 1, description: 'A saved lineup, by name or id.' }),
    ),
    fromSession: Type.Optional(
      Type.String({
        description:
          'Ask other models about a message of this Session: it joins as an Attempt, and each model forks just before the message.',
      }),
    ),
    messageNodeId: Type.Optional(Type.String({ minLength: 1 })),
    workspaceMode: Type.Optional(
      Type.Union([Type.Literal('separate-worktrees'), Type.Literal('shared-folder')]),
    ),
    fusion: Type.Optional(fusion),
    title: Type.Optional(waggleTitle),
    idempotencyKey: Type.Optional(Type.String({ minLength: 1 })),
  }),
  Type.Object({
    action: Type.Literal('waggle_wait'),
    groupId,
    timeoutMs: Type.Optional(Type.Integer({ minimum: 0, maximum: SESSION_QUERY_MAX_WAIT_MS })),
  }),
  Type.Object({ action: Type.Literal('waggle_read'), groupId }),
  Type.Object({
    action: Type.Literal('waggle_fuse'),
    groupId,
    memberSessionIds: Type.Optional(Type.Array(Type.String(), { minItems: 2 })),
    model: Type.Optional(Type.String({ minLength: 1 })),
    thinking: Type.Optional(Type.String()),
    idempotencyKey: Type.Optional(Type.String({ minLength: 1 })),
  }),
  Type.Object({
    action: Type.Literal('waggle_keep'),
    groupId,
    sessionId: Type.String(),
    removeOtherWorktrees: Type.Optional(Type.Boolean()),
  }),
  Type.Object({ action: Type.Literal('waggle_list') }),
  Type.Object({ action: Type.Literal('waggle_archive'), groupId }),
  Type.Object({ action: Type.Literal('waggle_rename'), groupId, title: waggleTitle }),
  Type.Object({ action: Type.Literal('waggle_retry'), sessionId: Type.String() }),
] as const
