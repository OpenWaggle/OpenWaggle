// The `openwaggle.sqlite` and `openwaggle.embeddings` payload schemas are the extension SDK's
// internal ones: the host decodes a request with the schemas the SDK's client checked it with.
export {
  extensionSqliteClosePayloadSchema,
  extensionSqliteGetPayloadSchema,
  extensionSqliteMigratePayloadSchema,
  extensionSqliteOpenPayloadSchema,
  extensionSqliteQueryPayloadSchema,
  extensionSqliteRunPayloadSchema,
  extensionSqliteTransactionPayloadSchema,
} from '@openwaggle/extension-sdk/internal/broker-schemas-sqlite'
export { extensionEmbeddingsEmbedPayloadSchema } from '@openwaggle/extension-sdk/internal/broker-schemas-embeddings'
