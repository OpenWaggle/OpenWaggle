import { unknownField } from './schema-fields.js'
import * as Schema from 'effect/Schema'
import {
  extensionCapabilityAuditEntrySchema,
  extensionInvokeErrorSchema,
  extensionHostContextResultSchema,
} from './broker-schemas-core.js'
import {
  extensionActionSelectProjectResultSchema,
  extensionSettingsGetResultSchema,
  extensionSettingsGetSettingResultSchema,
  extensionSettingsUpdateResultSchema,
  extensionSettingsUpdateSettingResultSchema,
  extensionStateReadResultSchema,
  extensionStateSelectedReadResultSchema,
} from './broker-schemas-openwaggle.js'
import {
  extensionEmbeddingsEmbedResultSchema,
  extensionEmbeddingsInfoResultSchema,
} from './broker-schemas-embeddings.js'
import { extensionMemoryNotifyChangedResultSchema } from './broker-schemas-memory.js'
import {
  extensionSessionResourcePublishResultSchema,
  extensionSessionResourcesListResultSchema,
} from './broker-schemas-resources.js'
import {
  extensionSqliteCloseResultSchema,
  extensionSqliteGetResultSchema,
  extensionSqliteMigrateResultSchema,
  extensionSqliteOpenResultSchema,
  extensionSqliteQueryResultSchema,
  extensionSqliteRunResultSchema,
  extensionSqliteTransactionResultSchema,
} from './broker-schemas-sqlite.js'
import {
  extensionRuntimeRegisterContributionResultSchema,
  extensionRuntimeUnregisterContributionResultSchema,
  extensionStorageDeleteResultSchema,
  extensionStorageGetResultSchema,
  extensionStorageListResultSchema,
  extensionStorageSetResultSchema,
} from './broker-schemas-storage.js'
import {
  extensionDocsDiscoverResultSchema,
  extensionDocsResolveTopicResultSchema,
} from './docs-schemas.js'

export const extensionInvokeSuccessValueSchema = Schema.Union([
  extensionHostContextResultSchema,
  extensionStorageGetResultSchema,
  extensionStorageSetResultSchema,
  extensionStorageDeleteResultSchema,
  extensionStorageListResultSchema,
  extensionStateReadResultSchema,
  extensionStateSelectedReadResultSchema,
  extensionActionSelectProjectResultSchema,
  extensionSettingsGetResultSchema,
  extensionSettingsUpdateResultSchema,
  extensionSettingsGetSettingResultSchema,
  extensionSettingsUpdateSettingResultSchema,
  extensionDocsDiscoverResultSchema,
  extensionDocsResolveTopicResultSchema,
  extensionRuntimeRegisterContributionResultSchema,
  extensionRuntimeUnregisterContributionResultSchema,
  extensionSessionResourcesListResultSchema,
  extensionSessionResourcePublishResultSchema,
  extensionSqliteOpenResultSchema,
  extensionSqliteQueryResultSchema,
  extensionSqliteGetResultSchema,
  extensionSqliteRunResultSchema,
  extensionSqliteTransactionResultSchema,
  extensionSqliteMigrateResultSchema,
  extensionSqliteCloseResultSchema,
  extensionEmbeddingsInfoResultSchema,
  extensionEmbeddingsEmbedResultSchema,
  extensionMemoryNotifyChangedResultSchema,
])

/** A broker success whose value is not decoded yet, as the SDK has declared it since 0.1. */
export const extensionInvokeSuccessSchema = Schema.Struct({
  ok: Schema.Literal(true),
  value: unknownField,
  audit: extensionCapabilityAuditEntrySchema,
})

/** A broker success whose value is one of the results the broker declares. */
export const extensionInvokeDeclaredSuccessSchema = Schema.Struct({
  ok: Schema.Literal(true),
  value: extensionInvokeSuccessValueSchema,
  audit: extensionCapabilityAuditEntrySchema,
})

export const extensionInvokeFailureSchema = Schema.Struct({
  ok: Schema.Literal(false),
  error: extensionInvokeErrorSchema,
  audit: Schema.optionalKey(extensionCapabilityAuditEntrySchema),
})

export const extensionInvokeResultSchema = Schema.Union([
  extensionInvokeSuccessSchema,
  extensionInvokeFailureSchema,
])

/** A broker result whose success value is one the broker declares. */
export const extensionInvokeDeclaredResultSchema = Schema.Union([
  extensionInvokeDeclaredSuccessSchema,
  extensionInvokeFailureSchema,
])
