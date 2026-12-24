import { MAX_NODE_TIMER_DELAY_MS } from '@shared/constants/time'
import { SESSION_COLLABORATION_COLLECTION_LIMIT } from '@shared/session-collaboration-collections'
import {
  SESSION_TITLE_MAX_LENGTH,
  SESSION_TITLE_MIN_LENGTH,
  SESSION_TITLE_NON_BLANK_PATTERN,
} from '@shared/session-title'
import { DELEGATION_STATES } from '@shared/types/session-collaboration'
import {
  SESSION_QUERY_DISCOVERY_LIMIT,
  SESSION_QUERY_MAX_WAIT_MS,
  SESSION_QUERY_WAIT_TARGET_LIMIT,
} from '@shared/types/session-query'
import { type Static, Type } from 'typebox'
import { sessionsToolAgentDefinitionParameters } from './sessions-tool-agent-definition-parameters'
import { sessionsToolAttachmentPaths as attachmentPaths } from './sessions-tool-attachment-parameters'
import {
  sessionsToolAgentDefinitionName,
  sessionsToolCatalogScope,
  sessionsToolListArchived,
  sessionsToolProjectPath,
  sessionsToolSearchIncludeArchived,
} from './sessions-tool-catalog-parameters'
import { sessionsToolCollaborationParameters } from './sessions-tool-collaboration-parameters'
import { sessionsToolControlParameters } from './sessions-tool-control-parameters'
import { delegationsConflictsParameter } from './sessions-tool-delegation-extra-parameters'
import { sessionsToolExportOperationParameters } from './sessions-tool-export-operation-parameters'
import { sessionsToolReadParameters } from './sessions-tool-query-parameters'
import { sessionsToolQueueParameters } from './sessions-tool-queue-parameters'
import { sessionsToolScheduleParameters } from './sessions-tool-schedule-parameters'
import { sessionsToolWaggleParameters } from './sessions-tool-waggle-parameters'
import { sessionsToolWorktreeParameters } from './sessions-tool-worktree'

const sessionTitle = Type.String({
  minLength: SESSION_TITLE_MIN_LENGTH,
  maxLength: SESSION_TITLE_MAX_LENGTH,
  pattern: SESSION_TITLE_NON_BLANK_PATTERN,
})

const workspace = Type.Optional(
  Type.Union([Type.Literal('share-parent'), Type.Literal('local'), Type.Literal('new-worktree')]),
)

const rootWorkspace = Type.Optional(
  Type.Union([
    Type.Literal('current'),
    Type.Literal('local'),
    Type.Literal('new-worktree'),
    Type.Literal('existing'),
  ]),
)

const rootSpecialization = {
  agent: sessionsToolAgentDefinitionName,
  model: Type.Optional(Type.String()),
  thinking: Type.Optional(Type.String()),
}

// Flattened for registration: root-level anyOf unions break argument emission (#218).
export const sessionsToolParameters = Type.Union([
  Type.Object({
    action: Type.Literal('create'),
    projectPath: sessionsToolProjectPath,
    title: Type.Optional(sessionTitle),
    workspace: rootWorkspace,
    workspaceId: Type.Optional(Type.String()),
    baseRef: Type.Optional(Type.String()),
    startFromOrigin: Type.Optional(Type.Boolean()),
    ...rootSpecialization,
  }),
  Type.Object({
    action: Type.Literal('fork'),
    sessionId: Type.Optional(Type.String()),
    targetNodeId: Type.Optional(Type.String()),
    position: Type.Optional(Type.Union([Type.Literal('before'), Type.Literal('at')])),
    title: Type.Optional(sessionTitle),
    workspace: Type.Optional(
      Type.Union([
        Type.Literal('share-source'),
        Type.Literal('local'),
        Type.Literal('new-worktree'),
        Type.Literal('existing'),
      ]),
    ),
    workspaceId: Type.Optional(Type.String()),
    baseRef: Type.Optional(Type.String()),
    startFromOrigin: Type.Optional(Type.Boolean()),
  }),
  Type.Object({
    action: Type.Literal('launch'),
    objective: Type.String({ minLength: 1 }),
    projectPath: sessionsToolProjectPath,
    title: Type.Optional(sessionTitle),
    workspace: rootWorkspace,
    workspaceId: Type.Optional(Type.String()),
    baseRef: Type.Optional(Type.String()),
    startFromOrigin: Type.Optional(Type.Boolean()),
    authorization: Type.Optional(
      Type.Union([Type.Literal('ask-for-approval'), Type.Literal('yolo')]),
    ),
    interactionTimeoutMs: Type.Optional(
      Type.Integer({ minimum: 0, maximum: MAX_NODE_TIMER_DELAY_MS }),
    ),
    attachmentPaths,
    ...rootSpecialization,
  }),
  Type.Object({
    action: Type.Literal('spawn'),
    objective: Type.String({ minLength: 1 }),
    title: Type.Optional(sessionTitle),
    workspace,
    baseRef: Type.Optional(Type.String()),
    startFromOrigin: Type.Optional(Type.Boolean()),
    ...rootSpecialization,
    deliverables: Type.Optional(
      Type.Array(Type.String(), {
        maxItems: SESSION_COLLABORATION_COLLECTION_LIMIT,
        uniqueItems: true,
      }),
    ),
    acceptanceCriteria: Type.Optional(
      Type.Array(Type.String(), {
        maxItems: SESSION_COLLABORATION_COLLECTION_LIMIT,
        uniqueItems: true,
      }),
    ),
    resourceReferences: Type.Optional(
      Type.Array(Type.String(), {
        maxItems: SESSION_COLLABORATION_COLLECTION_LIMIT,
        uniqueItems: true,
      }),
    ),
    authorization: Type.Optional(
      Type.Union([Type.Literal('ask-for-approval'), Type.Literal('yolo')]),
    ),
    interactionTimeoutMs: Type.Optional(
      Type.Integer({ minimum: 0, maximum: MAX_NODE_TIMER_DELAY_MS }),
    ),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('message'),
    sessionId: Type.String(),
    text: Type.String({ minLength: 1 }),
    authorization: Type.Optional(
      Type.Union([Type.Literal('ask-for-approval'), Type.Literal('yolo')]),
    ),
    model: Type.Optional(Type.String()),
    thinking: Type.Optional(Type.String()),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('start'),
    sessionId: Type.String(),
    text: Type.String({ minLength: 1 }),
    authorization: Type.Optional(
      Type.Union([Type.Literal('ask-for-approval'), Type.Literal('yolo')]),
    ),
    interactionTimeoutMs: Type.Optional(
      Type.Integer({ minimum: 0, maximum: MAX_NODE_TIMER_DELAY_MS }),
    ),
    model: Type.Optional(Type.String()),
    thinking: Type.Optional(Type.String()),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('follow_up'),
    sessionId: Type.String(),
    text: Type.String({ minLength: 1 }),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('steer'),
    sessionId: Type.String(),
    text: Type.String({ minLength: 1 }),
    expectedRunId: Type.String(),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('replace'),
    sessionId: Type.String(),
    text: Type.String({ minLength: 1 }),
    expectedRunId: Type.String(),
    attachmentPaths,
  }),
  Type.Object({
    action: Type.Literal('promote'),
    sessionId: Type.String(),
    followUpId: Type.String(),
    expectedRunId: Type.String(),
  }),
  Type.Object({
    action: Type.Literal('rename'),
    sessionId: Type.String(),
    title: sessionTitle,
  }),
  Type.Object({
    action: Type.Union([Type.Literal('archive'), Type.Literal('unarchive')]),
    sessionId: Type.String(),
  }),
  Type.Object({
    action: Type.Literal('handoff'),
    sessionId: Type.String(),
    workspace: Type.Union([
      Type.Literal('local'),
      Type.Literal('new-worktree'),
      Type.Literal('existing'),
    ]),
    workspaceId: Type.Optional(Type.String()),
    baseRef: Type.Optional(Type.String()),
    startFromOrigin: Type.Optional(Type.Boolean()),
  }),
  ...sessionsToolWorktreeParameters,
  ...sessionsToolControlParameters,
  ...sessionsToolCollaborationParameters,
  Type.Object({
    action: Type.Literal('delegations_list'),
    catalogScope: sessionsToolCatalogScope,
    projectPath: sessionsToolProjectPath,
    parentSessionId: Type.Optional(Type.String()),
    workerSessionId: Type.Optional(Type.String()),
    states: Type.Optional(
      Type.Array(
        Type.Union([
          Type.Literal('working'),
          Type.Literal('waiting'),
          Type.Literal('needs_attention'),
          Type.Literal('ready_for_review'),
          Type.Literal('revision_requested'),
          Type.Literal('accepted'),
          Type.Literal('cancelled'),
        ]),
        { maxItems: DELEGATION_STATES.length, uniqueItems: true },
      ),
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_QUERY_DISCOVERY_LIMIT })),
    cursor: Type.Optional(Type.String()),
  }),
  Type.Object({
    action: Type.Literal('delegations_read'),
    delegationId: Type.String(),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_QUERY_DISCOVERY_LIMIT })),
    cursor: Type.Optional(Type.String()),
  }),
  delegationsConflictsParameter,
  Type.Object({
    action: Type.Literal('list'),
    catalogScope: sessionsToolCatalogScope,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_QUERY_DISCOVERY_LIMIT })),
    cursor: Type.Optional(Type.String()),
    projectPath: sessionsToolProjectPath,
    parentSessionId: Type.Optional(Type.String()),
    archived: sessionsToolListArchived,
  }),
  Type.Object({
    action: Type.Literal('search'),
    catalogScope: sessionsToolCatalogScope,
    query: Type.String({ minLength: 1 }),
    projectPath: sessionsToolProjectPath,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_QUERY_DISCOVERY_LIMIT })),
    cursor: Type.Optional(Type.String()),
    fullTranscript: Type.Optional(
      Type.Boolean({
        description:
          'Search transcript text as well as titles, tasks and previews; each transcript match gives a snippet of the best, most recent matching message and its transcriptMatch (nodeId, runId, createdOrder). Defaults to true when you can read Sessions; false searches only titles, tasks and previews.',
      }),
    ),
    mode: Type.Optional(
      Type.Union([Type.Literal('hybrid'), Type.Literal('lexical'), Type.Literal('semantic')], {
        description: 'Defaults to lexical (word matching) with fullTranscript, hybrid without it.',
      }),
    ),
    includeArchived: sessionsToolSearchIncludeArchived,
    requireFresh: Type.Optional(Type.Boolean()),
    waitTimeoutMs: Type.Optional(Type.Integer({ minimum: 0, maximum: SESSION_QUERY_MAX_WAIT_MS })),
  }),
  ...sessionsToolReadParameters,
  ...sessionsToolQueueParameters,
  ...sessionsToolExportOperationParameters,
  ...sessionsToolScheduleParameters,
  ...sessionsToolWaggleParameters,
  Type.Object({
    action: Type.Literal('wait'),
    sessionIds: Type.Array(Type.String(), {
      minItems: 1,
      maxItems: SESSION_QUERY_WAIT_TARGET_LIMIT,
    }),
    condition: Type.Optional(
      Type.Union([
        Type.Literal('idle'),
        Type.Literal('queue-empty'),
        Type.Literal('state-revision-after'),
        Type.Literal('report-delivered'),
        Type.Literal('correlated-reply'),
      ]),
    ),
    afterStateRevision: Type.Optional(Type.Integer({ minimum: 0 })),
    reportId: Type.Optional(Type.String({ minLength: 1 })),
    correlationId: Type.Optional(Type.String({ minLength: 1 })),
    timeoutMs: Type.Integer({ minimum: 0, maximum: SESSION_QUERY_MAX_WAIT_MS }),
  }),
  ...sessionsToolAgentDefinitionParameters,
])

export type SessionsToolParameters = Static<typeof sessionsToolParameters>
