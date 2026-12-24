import { ATTACHMENT } from '@shared/constants/resource-limits'
import { decodeUnknownExactOrThrow, Schema, SchemaCheck, unknownField } from '@shared/schema'

import {
  isLocalSessionProfileCredential,
  LOCAL_SESSION_PROFILE_NAME_MAX_LENGTH,
} from '@shared/types/local-session-profile'
import {
  LOCAL_SESSION_MAX_CLIENT_VERSION_LENGTH,
  LOCAL_SESSION_MAX_SUPPORTED_REVISIONS,
  LOCAL_SESSION_PROTOCOL_NAME,
  LOCAL_SESSION_SUBSCRIPTION_SESSION_LIMIT,
  SESSION_WAGGLE_CONTRACT_VERSION,
} from '@shared/types/local-session-protocol'
import { desktopServiceRequestSchema } from './desktop-service'
import { hostUiV1RequestSchema } from './host-ui-protocol'
import { localHostRequestSchema } from './local-host'
import { requiredLocalSessionCommandRevision } from './local-session-command-revision'
import {
  localSessionMachineFrameSchema,
  localSessionStreamAckFrameSchema,
} from './local-session-machine'
import { localSessionNegotiationResultSchema } from './local-session-negotiation'
import { localSessionProfileAuthoritySchema } from './local-session-profile'
import { localSessionProfileManagementRequestSchema } from './local-session-profile-management'
import { localUiCommandSchema } from './local-ui-command'
import { localUpdateRequestSchema } from './local-update'
import { parallelWaggleOperationRequestSchema } from './parallel-waggle-operations'
import { scheduledTasksRequestSchema } from './scheduled-task'
import { sessionHostEventCursorSchema } from './session-host-event-cursor'
import { sessionControlMutationRequestSchema } from './session-control'
import {
  sessionInputIdSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { sessionLifecycleRequestSchema } from './session-lifecycle'
import { sessionQueryRequestSchema } from './session-query'
import { agentSendPayloadSchema, browserPreviewAttachmentSchema } from './validation'
import { waggleConfigSchema } from './waggle'

const localSessionCredentialSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value) => isLocalSessionProfileCredential(value) || 'Invalid credential format.',
    ),
  ),
)
const localSessionProfileNameSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(LOCAL_SESSION_PROFILE_NAME_MAX_LENGTH)),
  Schema.check(
    Schema.makeFilter((value) => value.trim() === value || 'Profile names must be trimmed.'),
  ),
)

export const localSessionClientHelloSchema = Schema.Struct({
  protocol: Schema.Literal(LOCAL_SESSION_PROTOCOL_NAME),
  supportedRevisions: Schema.Array(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.positive())),
  ).pipe(
    Schema.check(SchemaCheck.minItems(1)),
    Schema.check(SchemaCheck.maxItems(LOCAL_SESSION_MAX_SUPPORTED_REVISIONS)),
  ),
  clientKind: Schema.Literals(['gui', 'cli', 'mcp', 'internal']),
  clientVersion: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(LOCAL_SESSION_MAX_CLIENT_VERSION_LENGTH)),
  ),
  workingDirectory: Schema.optionalKey(sessionInputPathSchema),
  profile: Schema.optionalKey(localSessionProfileNameSchema),
  transientAuthority: Schema.optionalKey(localSessionProfileAuthoritySchema),
  credential: Schema.optionalKey(localSessionCredentialSchema),
})

export const localSessionClientFrameSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('command'),
    requestId: sessionInputIdSchema,
    payload: unknownField,
  }),
  Schema.Struct({
    kind: Schema.Literal('subscribe'),
    requestId: sessionInputIdSchema,
    after: Schema.optionalKey(sessionHostEventCursorSchema),
    sessionIds: Schema.optionalKey(
      Schema.Array(sessionInputIdSchema).pipe(
        Schema.check(SchemaCheck.maxItems(LOCAL_SESSION_SUBSCRIPTION_SESSION_LIMIT)),
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('unsubscribe'),
    requestId: sessionInputIdSchema,
    subscriptionId: sessionInputIdSchema,
  }),
  localSessionMachineFrameSchema,
  localSessionStreamAckFrameSchema,
])

/** A Scheduled tasks command, as the window, the CLI and the Hive tool send it to the Host. */
export const localScheduledTasksCommandPayloadSchema = Schema.Struct({
  contract: Schema.Literal('scheduled-tasks-v1'),
  request: scheduledTasksRequestSchema,
})

/** A Parallel Waggle operation of a caller other than the window (v1.1, ADR 0106). */
export const localParallelWaggleCommandPayloadSchema = Schema.Struct({
  contract: Schema.Literal('parallel-waggle-v1'),
  request: parallelWaggleOperationRequestSchema,
})

export const localSessionCommandPayloadSchema = Schema.Union([
  Schema.Struct({
    contract: Schema.Literal('desktop-service-v1'),
    request: desktopServiceRequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('local-attachments-v1'),
    request: Schema.Struct({
      requestId: sessionInputIdSchema,
      entries: Schema.Array(
        Schema.Struct({
          path: sessionInputPathSchema,
          origin: Schema.optionalKey(
            Schema.Literals([
              'user-file',
              'auto-paste-text',
              'browser-preview',
              'session-resource',
            ]),
          ),
          browserPreview: Schema.optionalKey(browserPreviewAttachmentSchema),
          browserAnnotationText: Schema.optionalKey(
            Schema.String.pipe(
              Schema.check(SchemaCheck.maxLength(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)),
            ),
          ),
        }),
      ).pipe(Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT))),
      /**
       * Prepared for a Chat (ADR 0076): a file of a type the reader refuses becomes a `file`
       * attachment, which the agent gets only as its copy in the Chat folder.
       */
      forChat: Schema.optionalKey(Schema.Literal(true)),
    }),
  }),
  Schema.Struct({
    contract: Schema.Literal('local-ui-v1'),
    request: Schema.Struct({
      requestId: sessionInputIdSchema,
      command: localUiCommandSchema,
    }),
  }),
  Schema.Struct({
    contract: Schema.Literal('local-access-v1'),
    request: localSessionProfileManagementRequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('session-control-v2'),
    request: sessionControlMutationRequestSchema,
    transport: Schema.optionalKey(
      Schema.Struct({
        attachmentPaths: Schema.Array(sessionInputPathSchema).pipe(
          Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT)),
        ),
      }),
    ),
  }),
  Schema.Struct({
    contract: Schema.Literal('session-lifecycle-v2'),
    request: sessionLifecycleRequestSchema,
    transport: Schema.optionalKey(
      Schema.Struct({
        attachmentPaths: Schema.Array(sessionInputPathSchema).pipe(
          Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT)),
        ),
      }),
    ),
  }),
  Schema.Struct({
    contract: Schema.Literal('session-query-v2'),
    request: sessionQueryRequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('host-ui-v1'),
    request: hostUiV1RequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('local-update-v1'),
    request: localUpdateRequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('local-host-v1'),
    request: localHostRequestSchema,
  }),
  Schema.Struct({
    contract: Schema.Literal('local-compaction-v1'),
    request: Schema.Struct({
      requestId: sessionInputIdSchema,
      sessionId: sessionInputIdSchema,
      model: sessionInputIdSchema,
      customInstructions: Schema.optionalKey(sessionInputTextSchema),
    }),
  }),
  Schema.Struct({
    contract: Schema.Literal('local-compaction-cancel-v1'),
    request: Schema.Struct({
      requestId: sessionInputIdSchema,
      sessionId: sessionInputIdSchema,
    }),
  }),
  Schema.Struct({
    contract: Schema.Literal('session-waggle-v1'),
    request: Schema.Struct({
      contractVersion: Schema.Literal(SESSION_WAGGLE_CONTRACT_VERSION),
      requestId: sessionInputIdSchema,
      idempotencyKey: sessionInputIdSchema,
      sessionId: sessionInputIdSchema,
      payload: agentSendPayloadSchema,
      model: sessionInputIdSchema,
      config: waggleConfigSchema,
    }),
  }),
  Schema.Struct({
    contract: Schema.Literal('session-waggle-cancel-v1'),
    request: Schema.Struct({
      contractVersion: Schema.Literal(SESSION_WAGGLE_CONTRACT_VERSION),
      requestId: sessionInputIdSchema,
      sessionId: sessionInputIdSchema,
    }),
  }),
  localScheduledTasksCommandPayloadSchema,
  localParallelWaggleCommandPayloadSchema,
])

export function decodeLocalSessionClientHello(value: unknown) {
  return decodeUnknownExactOrThrow(localSessionClientHelloSchema, value)
}

export function decodeLocalSessionClientFrame(value: unknown) {
  return decodeUnknownExactOrThrow(localSessionClientFrameSchema, value)
}

export function decodeLocalSessionCommandPayload(value: unknown) {
  return decodeUnknownExactOrThrow(localSessionCommandPayloadSchema, value)
}

export function decodeLocalSessionCommandPayloadForRevision(value: unknown, revision: number) {
  const payload = decodeLocalSessionCommandPayload(value)
  const requiredRevision = requiredLocalSessionCommandRevision(payload)
  if (requiredRevision !== undefined && revision < requiredRevision) {
    throw new Error(`This command requires Local Session protocol revision ${requiredRevision}.`)
  }
  return payload
}

export function decodeLocalSessionNegotiationResult(value: unknown) {
  return decodeUnknownExactOrThrow(localSessionNegotiationResultSchema, value)
}
