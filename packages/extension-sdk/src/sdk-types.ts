import type { ExtensionEmbeddingsSdk } from './embeddings.js'
import type { JsonValue } from './json.js'
import type { ExtensionMemoryNotifierSdk, ExtensionMemorySdk } from './memory.js'
import type { ExtensionSqliteSdk } from './sqlite.js'
import type {
  ExtensionActionSelectProjectResult,
  ExtensionDocsDiscoverPayload,
  ExtensionDocsDiscoverResult,
  ExtensionDocsResolveTopicPayload,
  ExtensionDocsResolveTopicResult,
  ExtensionInvokeFailure,
  ExtensionInvokeInput,
  ExtensionInvokeResult,
  ExtensionInvokeScope,
  ExtensionInvokeSuccess,
  ExtensionModelPreferencesSettingsPatch,
  ExtensionRuntimeRegisterContributionPayload,
  ExtensionRuntimeRegisterContributionResult,
  ExtensionRuntimeUnregisterContributionPayload,
  ExtensionRuntimeUnregisterContributionResult,
  ExtensionSessionResourcePublishPayload,
  ExtensionSessionResourcePublishResult,
  ExtensionSessionResourcesListPayload,
  ExtensionSessionResourcesListResult,
  ExtensionSettingsGetResult,
  ExtensionSettingsGetSettingResult,
  ExtensionSettingsUpdatePayload,
  ExtensionSettingsUpdateResult,
  ExtensionSettingsUpdateSettingResult,
  ExtensionStateCurrentBranchReadResult,
  ExtensionStateCurrentProjectReadResult,
  ExtensionStateCurrentSessionReadResult,
  ExtensionStateModelPreferencesReadResult,
  ExtensionStateReadResult,
  ExtensionStateRecentProjectsReadResult,
  ExtensionStorageDeleteResult,
  ExtensionStorageGetResult,
  ExtensionStorageListResult,
  ExtensionStorageSetResult,
} from './types.js'

export type ExtensionOperationSuccess<TValue> = ExtensionInvokeSuccess<TValue>
export type ExtensionStorageGetOperationResult =
  | ExtensionOperationSuccess<ExtensionStorageGetResult>
  | ExtensionInvokeFailure
export type ExtensionStorageSetOperationResult =
  | ExtensionOperationSuccess<ExtensionStorageSetResult>
  | ExtensionInvokeFailure
export type ExtensionStorageDeleteOperationResult =
  | ExtensionOperationSuccess<ExtensionStorageDeleteResult>
  | ExtensionInvokeFailure
export type ExtensionStorageListOperationResult =
  | ExtensionOperationSuccess<ExtensionStorageListResult>
  | ExtensionInvokeFailure
export type ExtensionRuntimeRegisterContributionOperationResult =
  | ExtensionOperationSuccess<ExtensionRuntimeRegisterContributionResult>
  | ExtensionInvokeFailure
export type ExtensionRuntimeUnregisterContributionOperationResult =
  | ExtensionOperationSuccess<ExtensionRuntimeUnregisterContributionResult>
  | ExtensionInvokeFailure
export type ExtensionStateReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateReadResult>
  | ExtensionInvokeFailure
export type ExtensionStateCurrentProjectReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateCurrentProjectReadResult>
  | ExtensionInvokeFailure
export type ExtensionStateCurrentSessionReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateCurrentSessionReadResult>
  | ExtensionInvokeFailure
export type ExtensionStateCurrentBranchReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateCurrentBranchReadResult>
  | ExtensionInvokeFailure
export type ExtensionStateRecentProjectsReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateRecentProjectsReadResult>
  | ExtensionInvokeFailure
export type ExtensionStateModelPreferencesReadOperationResult =
  | ExtensionOperationSuccess<ExtensionStateModelPreferencesReadResult>
  | ExtensionInvokeFailure
export type ExtensionSelectProjectOperationResult =
  | ExtensionOperationSuccess<ExtensionActionSelectProjectResult>
  | ExtensionInvokeFailure
export type ExtensionDocsDiscoverOperationResult =
  | ExtensionOperationSuccess<ExtensionDocsDiscoverResult>
  | ExtensionInvokeFailure
export type ExtensionDocsResolveTopicOperationResult =
  | ExtensionOperationSuccess<ExtensionDocsResolveTopicResult>
  | ExtensionInvokeFailure
export type ExtensionSettingsGetOperationResult =
  | ExtensionOperationSuccess<ExtensionSettingsGetResult>
  | ExtensionInvokeFailure
export type ExtensionSettingsGetSettingOperationResult =
  | ExtensionOperationSuccess<ExtensionSettingsGetSettingResult>
  | ExtensionInvokeFailure
export type ExtensionSettingsUpdateOperationResult =
  | ExtensionOperationSuccess<ExtensionSettingsUpdateResult>
  | ExtensionInvokeFailure
export type ExtensionSettingsUpdateSettingOperationResult =
  | ExtensionOperationSuccess<ExtensionSettingsUpdateSettingResult>
  | ExtensionInvokeFailure
export type ExtensionSessionResourcesListOperationResult =
  | ExtensionOperationSuccess<ExtensionSessionResourcesListResult>
  | ExtensionInvokeFailure
export type ExtensionSessionResourcePublishOperationResult =
  | ExtensionOperationSuccess<ExtensionSessionResourcePublishResult>
  | ExtensionInvokeFailure

export interface ExtensionSdkIdentity {
  readonly extensionId: string
  readonly contributionId: string
}

export interface ExtensionSdkInvokeRequest {
  readonly capability: string
  readonly method: string
  readonly scope: ExtensionInvokeScope
  readonly payload?: unknown
}

export type ExtensionBrokerTransport = (
  input: ExtensionInvokeInput,
) => Promise<ExtensionInvokeResult>

export type ExtensionSdkInvoke = (
  request: ExtensionSdkInvokeRequest,
) => Promise<ExtensionInvokeResult>

export interface ExtensionStorageScopeSdk {
  readonly get: (
    scope: ExtensionInvokeScope,
    key: string,
  ) => Promise<ExtensionInvokeResult<ExtensionStorageGetResult>>
  readonly set: (
    scope: ExtensionInvokeScope,
    key: string,
    value: JsonValue,
  ) => Promise<ExtensionInvokeResult<ExtensionStorageSetResult>>
  readonly delete: (
    scope: ExtensionInvokeScope,
    key: string,
  ) => Promise<ExtensionInvokeResult<ExtensionStorageDeleteResult>>
  readonly list: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStorageListResult>>
}

export interface ExtensionPackageStorageKindSdk {
  readonly global: ExtensionStorageScopeSdk
  readonly project: ExtensionStorageScopeSdk
}

export interface ExtensionPackageStorageSdk {
  readonly packageState: ExtensionPackageStorageKindSdk
  readonly packageConfig: ExtensionPackageStorageKindSdk
}

export interface ExtensionOpenWaggleStateSdk {
  readonly get: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateReadResult>>
  readonly readCurrentProject: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateCurrentProjectReadResult>>
  readonly readCurrentSession: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateCurrentSessionReadResult>>
  readonly readCurrentBranch: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateCurrentBranchReadResult>>
  readonly readRecentProjects: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateRecentProjectsReadResult>>
  readonly readModelPreferences: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionStateModelPreferencesReadResult>>
}

export interface ExtensionOpenWaggleSettingsSdk {
  readonly get: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsGetResult>>
  readonly getModelPreferences: (
    scope: ExtensionInvokeScope,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>
  readonly updateModelPreferences: (
    scope: ExtensionInvokeScope,
    value: ExtensionModelPreferencesSettingsPatch,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>
  readonly getProjectDisplayName: (
    scope: ExtensionInvokeScope,
    projectPath: string,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>
  readonly setProjectDisplayName: (
    scope: ExtensionInvokeScope,
    projectPath: string,
    value: string | null,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>
  readonly update: (
    scope: ExtensionInvokeScope,
    settings: ExtensionSettingsUpdatePayload,
  ) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateResult>>
}

/** What the folder dialog of `openWaggle.actions.chooseFolder` shows. */
export interface ExtensionChooseFolderInput {
  /** The dialog's title, up to 200 characters, after the extension's name: `<Extension>: <title>`. */
  readonly title?: string
  /** The folder the dialog opens in, up to 4,096 characters. */
  readonly defaultPath?: string
}

/** The folder the person chose. */
export interface ExtensionChosenFolder {
  readonly path: string
}

export interface ExtensionOpenWaggleSdk {
  readonly state: ExtensionOpenWaggleStateSdk
  readonly actions: {
    readonly selectProject: (
      scope: ExtensionInvokeScope,
      projectPath: string,
    ) => Promise<ExtensionInvokeResult<ExtensionActionSelectProjectResult>>
    readonly openExternal: (url: string) => Promise<void>
    /**
     * Opens the window's folder dialog, which can make a new folder. `null` on cancel, while another
     * folder dialog is open, for input it cannot read, and under automation (no dialog opens). A
     * frame only: a `trusted.main` module has no window and gets an error.
     */
    readonly chooseFolder: (
      input?: ExtensionChooseFolderInput,
    ) => Promise<ExtensionChosenFolder | null>
  }
  readonly settings: ExtensionOpenWaggleSettingsSdk
  readonly docs: {
    readonly discover: (
      scope: ExtensionInvokeScope,
      input?: ExtensionDocsDiscoverPayload,
    ) => Promise<ExtensionInvokeResult<ExtensionDocsDiscoverResult>>
    readonly resolveTopic: (
      scope: ExtensionInvokeScope,
      input: ExtensionDocsResolveTopicPayload,
    ) => Promise<ExtensionInvokeResult<ExtensionDocsResolveTopicResult>>
  }
  readonly resources: ExtensionOpenWaggleResourcesSdk
}

export type ExtensionSessionInvokeScope = Extract<
  ExtensionInvokeScope,
  { readonly kind: 'session' }
>

export interface ExtensionOpenWaggleResourcesSdk {
  readonly list: (
    scope: ExtensionSessionInvokeScope,
    input?: ExtensionSessionResourcesListPayload,
  ) => Promise<ExtensionInvokeResult<ExtensionSessionResourcesListResult>>
  readonly publish: (
    scope: ExtensionSessionInvokeScope,
    resource: ExtensionSessionResourcePublishPayload,
  ) => Promise<ExtensionInvokeResult<ExtensionSessionResourcePublishResult>>
}

/** @deprecated Use {@link ExtensionOpenWaggleResourcesSdk}. */
export type ExtensionOpenWaggleSessionResourcesSdk = ExtensionOpenWaggleResourcesSdk

export interface ExtensionRuntimeContributionSdk {
  readonly registerContribution: (
    scope: ExtensionInvokeScope,
    registration: ExtensionRuntimeRegisterContributionPayload,
  ) => Promise<ExtensionInvokeResult<ExtensionRuntimeRegisterContributionResult>>
  readonly unregisterContribution: (
    scope: ExtensionInvokeScope,
    unregistration: ExtensionRuntimeUnregisterContributionPayload,
  ) => Promise<ExtensionInvokeResult<ExtensionRuntimeUnregisterContributionResult>>
}

interface ExtensionBrokerSdkCapabilities {
  readonly invoke: ExtensionSdkInvoke
  readonly hostContext: {
    readonly getScope: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult>
  }
  readonly storage: ExtensionPackageStorageSdk
  readonly openWaggle: ExtensionOpenWaggleSdk
  readonly runtime: ExtensionRuntimeContributionSdk
  /**
   * Present when the host supports the opt-in `openwaggle.sqlite` capability (ADR 0097). Typed
   * optional because an extension can run on a Host older than the one it was built against, and
   * the capability is opt-in: check it before use, or declare `openwaggle.sqlite` in `capabilities`
   * and read the `ExtensionCapabilityError` an older Host answers with.
   */
  readonly sqlite?: ExtensionSqliteSdk
  /**
   * Present when the host supports the opt-in `openwaggle.embeddings` capability (ADR 0097). Typed
   * optional for the same reason as `sqlite`: an older Host does not have it.
   */
  readonly embeddings?: ExtensionEmbeddingsSdk
}

/** The broker SDK a frame (`context.sdk` in a federated module) gets. */
export interface ExtensionBrokerSdk extends ExtensionBrokerSdkCapabilities {
  /** `notifyChanged` only; registering a provider is for the `trusted.main` module (ADR 0097). */
  readonly memory: ExtensionMemoryNotifierSdk
}

/** The broker SDK a `trusted.main` module gets (`context.sdk` in `activate`). */
export interface ExtensionMainBrokerSdk extends ExtensionBrokerSdkCapabilities {
  /**
   * Present on hosts that support extension Memory providers (ADR 0097). Typed optional because an
   * extension can run on a Host older than the one it was built against, which has no Memory
   * providers; check it before `registerProvider`. A frame's `memory` is always there, since a
   * frame is served by the Host it runs against.
   */
  readonly memory?: ExtensionMemorySdk
}

export interface CreateOpenWaggleSdkOptions {
  readonly openExternal?: (url: string) => Promise<void>
  readonly chooseFolder?: (
    input?: ExtensionChooseFolderInput,
  ) => Promise<ExtensionChosenFolder | null>
}
