// Generated from src/internal/type-sources/broker-result.ts by scripts/generate-extension-sdk-types.ts;
// do not edit. Regenerate with `bun run extension-sdk-types:generate`; the
// `extension-sdk-types` check step fails when this file no longer matches the schemas.

import type { ExtensionHostContextResult } from './broker.js'
import type { ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicResult } from './docs.js'
import type {
  ExtensionEmbeddingsEmbedBrokerResult,
  ExtensionEmbeddingsInfoBrokerResult,
  ExtensionMemoryNotifyChangedBrokerResult,
  ExtensionSqliteCloseBrokerResult,
  ExtensionSqliteGetBrokerResult,
  ExtensionSqliteMigrateBrokerResult,
  ExtensionSqliteOpenBrokerResult,
  ExtensionSqliteQueryBrokerResult,
  ExtensionSqliteRunBrokerResult,
  ExtensionSqliteTransactionBrokerResult,
} from './host-capabilities.js'
import type {
  ExtensionActionSelectProjectResult,
  ExtensionSessionResourcePublishResult,
  ExtensionSessionResourcesListResult,
  ExtensionSettingsGetResult,
  ExtensionSettingsGetSettingResult,
  ExtensionSettingsUpdateResult,
  ExtensionSettingsUpdateSettingResult,
  ExtensionStateCurrentBranchReadResult,
  ExtensionStateCurrentProjectReadResult,
  ExtensionStateCurrentSessionReadResult,
  ExtensionStateModelPreferencesReadResult,
  ExtensionStateReadResult,
  ExtensionStateRecentProjectsReadResult,
} from './openwaggle.js'
import type {
  ExtensionRuntimeRegisterContributionResult,
  ExtensionRuntimeUnregisterContributionResult,
  ExtensionStorageDeleteResult,
  ExtensionStorageGetResult,
  ExtensionStorageListResult,
  ExtensionStorageSetResult,
} from './storage.js'

/** Every result value the broker returns, one per capability method. */
export type ExtensionInvokeSuccessValue =
  | ExtensionActionSelectProjectResult
  | ExtensionDocsDiscoverResult
  | ExtensionDocsResolveTopicResult
  | ExtensionEmbeddingsEmbedBrokerResult
  | ExtensionEmbeddingsInfoBrokerResult
  | ExtensionHostContextResult
  | ExtensionMemoryNotifyChangedBrokerResult
  | ExtensionRuntimeRegisterContributionResult
  | ExtensionRuntimeUnregisterContributionResult
  | ExtensionSessionResourcePublishResult
  | ExtensionSessionResourcesListResult
  | ExtensionSettingsGetResult
  | ExtensionSettingsGetSettingResult
  | ExtensionSettingsUpdateResult
  | ExtensionSettingsUpdateSettingResult
  | ExtensionSqliteCloseBrokerResult
  | ExtensionSqliteGetBrokerResult
  | ExtensionSqliteMigrateBrokerResult
  | ExtensionSqliteOpenBrokerResult
  | ExtensionSqliteQueryBrokerResult
  | ExtensionSqliteRunBrokerResult
  | ExtensionSqliteTransactionBrokerResult
  | ExtensionStateCurrentBranchReadResult
  | ExtensionStateCurrentProjectReadResult
  | ExtensionStateCurrentSessionReadResult
  | ExtensionStateModelPreferencesReadResult
  | ExtensionStateReadResult
  | ExtensionStateRecentProjectsReadResult
  | ExtensionStorageDeleteResult
  | ExtensionStorageGetResult
  | ExtensionStorageListResult
  | ExtensionStorageSetResult
