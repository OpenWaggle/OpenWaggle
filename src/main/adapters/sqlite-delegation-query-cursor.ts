import { Schema } from '@shared/schema'
import {
  DELEGATION_HISTORY_KINDS,
  type DelegationReadCursor,
  type DelegationReadRequest,
  type DelegationsListRequest,
} from './sqlite-delegation-query-model'
import { decodeSessionQueryCursor } from './sqlite-session-query-support'

const delegationHistoryKindSchema = Schema.Literals(DELEGATION_HISTORY_KINDS)

/** How far each history kind reached when the first page was read. */
const historyHighWaterSchema = Schema.Struct({
  amendment: Schema.Number,
  claim: Schema.Number,
  conflict: Schema.Number,
  review: Schema.Number,
  specification: Schema.Number,
  submission: Schema.Number,
  transition: Schema.Number,
  'undeclared-write': Schema.Number,
  update: Schema.Number,
  verification: Schema.Number,
})

const delegationReadCursorSchema = Schema.Struct({
  createdAt: Schema.Number,
  kind: delegationHistoryKindSchema,
  cursorId: Schema.Number,
  through: historyHighWaterSchema,
})

export function readDelegationCursor(request: DelegationReadRequest) {
  const result: DelegationReadCursor | null | 'invalid' = decodeSessionQueryCursor(
    request.query.cursor,
    delegationReadCursorSchema,
  )
  return result
}

export function readDelegationListCursor(request: DelegationsListRequest) {
  return decodeSessionQueryCursor(
    request.query.cursor,
    Schema.Struct({ updatedAt: Schema.Number, delegationId: Schema.String }),
  )
}
