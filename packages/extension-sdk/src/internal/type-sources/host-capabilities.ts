/**
 * Broker result types for Host-managed `openwaggle.sqlite`, `openwaggle.embeddings` and
 * `openwaggle.memory` capabilities, inferred from their internal schemas and printed into
 * `src/generated/host-capabilities.ts` by `scripts/generate-extension-sdk-types.ts`.
 */
import type * as Embeddings from '../broker-schemas-embeddings.js'
import type * as Memory from '../broker-schemas-memory.js'
import type * as Sqlite from '../broker-schemas-sqlite.js'
import type { SchemaType } from '../schema.js'

/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteOpenResultSchema
>
/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteQueryResultSchema
>
/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteGetResultSchema
>
/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteRunResultSchema
>
/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteTransactionResultSchema
>
/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteMigrateResultSchema
>
/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = SchemaType<
  typeof Sqlite.extensionSqliteCloseResultSchema
>
/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult = SchemaType<
  typeof Embeddings.extensionEmbeddingsInfoResultSchema
>
/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult = SchemaType<
  typeof Embeddings.extensionEmbeddingsEmbedResultSchema
>
/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = SchemaType<
  typeof Memory.extensionMemoryNotifyChangedResultSchema
>
