// Generated from src/internal/type-sources/host-capabilities.ts by scripts/generate-extension-sdk-types.ts;
// do not edit. Regenerate with `bun run extension-sdk-types:generate`; the
// `extension-sdk-types` check step fails when this file no longer matches the schemas.

/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'open'
  readonly name: string
}

/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'query'
  readonly rows: readonly Readonly<Record<string, Uint8Array | boolean | number | string | null>>[]
}

/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'get'
  readonly row: Readonly<Record<string, Uint8Array | boolean | number | string | null>> | null
}

/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = {
  readonly changes: number
  readonly lastInsertRowid: number | string | null
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'run'
}

/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'transaction'
  readonly results: readonly {
    readonly changes: number
    readonly lastInsertRowid: number | string | null
  }[]
}

/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'migrate'
  readonly currentVersion: number
  readonly appliedVersions: readonly number[]
}

/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.sqlite'
  readonly databaseId: string
  readonly method: 'close'
  readonly closed: true
}

/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult =
  | {
      readonly extensionId: string
      readonly contributionId: string
      readonly capability: 'openwaggle.embeddings'
      readonly method: 'info'
      readonly available: false
      readonly state: 'downloading' | 'failed' | 'missing' | 'offline'
      readonly message?: string
    }
  | {
      readonly extensionId: string
      readonly contributionId: string
      readonly capability: 'openwaggle.embeddings'
      readonly method: 'info'
      readonly available: true
      readonly modelId: string
      readonly dimensions: number
    }

/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult =
  | {
      readonly extensionId: string
      readonly contributionId: string
      readonly capability: 'openwaggle.embeddings'
      readonly method: 'embed'
      readonly available: false
      readonly state: 'downloading' | 'failed' | 'missing' | 'offline'
      readonly message?: string
    }
  | {
      readonly extensionId: string
      readonly contributionId: string
      readonly capability: 'openwaggle.embeddings'
      readonly method: 'embed'
      readonly available: true
      readonly modelId: string
      readonly dimensions: number
      readonly vectors: readonly (readonly number[])[]
    }

/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = {
  readonly extensionId: string
  readonly contributionId: string
  readonly capability: 'openwaggle.memory'
  readonly method: 'notify-changed'
  readonly notified: true
}
