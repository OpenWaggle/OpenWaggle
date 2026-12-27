# @openwaggle/extension-sdk

Package path: `packages/extension-sdk`

## Export `.`

Types: `dist/index.d.ts`

### Declarations from `dist/index.d.ts`

```ts
export type * from './agent-loop.js';
export { ExtensionCapabilityError } from './capability-error.js';
export { OPENWAGGLE_EXTENSION, OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
export type * from './context.js';
export { createNoopExtensionSurfaceSdk, createOpenWaggleExtensionSharedModules, createOpenWaggleExtensionSurfaceContext, } from './context.js';
export type * from './docs.js';
export type * from './embeddings.js';
export type * from './json.js';
export type * from './main-runtime.js';
export type * from './manifest.js';
export { defineExtensionManifest } from './manifest.js';
export type * from './memory.js';
export { defineMemoryProvider } from './memory.js';
export { MemoryProviderRefusedError } from './memory-refusal.js';
export type * from './sdk-types.js';
export type * from './sqlite.js';
export type * from './syntax.js';
export { createPlainExtensionSyntaxResult } from './syntax.js';
export type * from './theme.js';
export { createOpenWaggleExtensionTheme, extensionThemeCssVariableEntries, OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES, } from './theme.js';
export type * from './types.js';
export type * from './ui.js';
export { createOpenWaggleExtensionUiStylesheet, extensionThemeCssVariableDeclarations, OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, openWaggleExtensionClassName, } from './ui.js';
```

### Declarations from `dist/agent-loop.d.ts`

```ts
export type * from './generated/agent-loop.js';
```

### Declarations from `dist/generated/agent-loop.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** A tool call, and its result once it has one, for a tool renderer. */
export type OpenWaggleToolCallSurfaceInput = {
    readonly surface: 'tool';
    readonly toolCall: {
        readonly id: string;
        readonly name: string;
        readonly input?: JsonValue;
    };
    readonly toolResult?: {
        readonly ok: boolean;
        readonly output?: JsonValue;
        readonly error?: string;
    };
};
/** A custom message for a custom message renderer. */
export type OpenWaggleCustomMessageSurfaceInput = {
    readonly surface: 'custom-message';
    readonly message: {
        readonly name: string;
        readonly payload?: JsonValue;
    };
};
/** An interaction request for an interaction renderer. */
export type OpenWaggleInteractionSurfaceInput = {
    readonly surface: 'interaction';
    readonly interaction: {
        readonly id: string;
        readonly customType: string;
        readonly payload?: JsonValue;
    };
};
/** The transcript a transcript renderer draws. */
export type OpenWaggleTranscriptSurfaceInput = {
    readonly surface: 'transcript';
    readonly transcript: {
        readonly sessionId?: string;
        readonly messageCount: number;
        readonly payload?: JsonValue;
    };
};
/** The status a status widget shows. */
export type OpenWaggleStatusSurfaceInput = {
    readonly surface: 'status';
    readonly status: {
        readonly label: string;
        readonly payload?: JsonValue;
    };
};
/** What the host passes a renderer surface, by surface. */
export type OpenWaggleAgentLoopSurfaceInput = OpenWaggleCustomMessageSurfaceInput | OpenWaggleInteractionSurfaceInput | OpenWaggleStatusSurfaceInput | OpenWaggleToolCallSurfaceInput | OpenWaggleTranscriptSurfaceInput;
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

### Declarations from `dist/capability-error.d.ts`

```ts
import type { ExtensionInvokeFailureCode } from './generated/broker.js';
/**
 * Thrown by high-level Host capability helpers (such as `sdk.sqlite` and `sdk.embeddings`) when
 * the broker rejects an invocation or returns a payload that fails validation.
 */
export declare class ExtensionCapabilityError extends Error {
    readonly code: ExtensionInvokeFailureCode;
    readonly capability: string;
    readonly method: string;
    readonly issues?: readonly string[];
    constructor(input: {
        readonly code: ExtensionInvokeFailureCode;
        readonly capability: string;
        readonly method: string;
        readonly message: string;
        readonly issues?: readonly string[];
    });
}
```

### Declarations from `dist/generated/broker.d.ts`

```ts
/** Why a broker call failed. */
export type ExtensionInvokeFailureCode = 'disabled-extension' | 'host-error' | 'invalid-input' | 'invalid-payload' | 'out-of-scope' | 'transport-failed' | 'undeclared-capability' | 'undeclared-method' | 'undeclared-scope' | 'unknown-contribution' | 'unknown-extension' | 'unsupported-capability' | 'unsupported-method';
/** Whether the broker ran a call or refused it. */
export type ExtensionInvokeOutcome = 'rejected' | 'succeeded';
/** Where a broker call applies: the app, a project, a session or a branch. */
export type ExtensionInvokeScope = {
    readonly kind: 'app';
} | {
    readonly kind: 'branch';
    readonly projectPath: string;
    readonly sessionId: string;
    readonly branchId: string;
} | {
    readonly kind: 'project';
    readonly projectPath: string;
} | {
    readonly kind: 'session';
    readonly projectPath: string;
    readonly sessionId: string;
};
/** One broker call as the host receives it. */
export type ExtensionInvokeInput = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
};
/** Why the broker refused or failed a call. */
export type ExtensionInvokeError = {
    readonly code: ExtensionInvokeFailureCode;
    readonly message: string;
    readonly issues?: readonly string[];
};
/** The audit record the broker keeps for every call. */
export type ExtensionCapabilityAuditEntry = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly outcome: ExtensionInvokeOutcome;
    readonly timestamp: number;
    readonly failureCode?: ExtensionInvokeFailureCode;
};
/** A broker call that failed. */
export type ExtensionInvokeFailure = {
    readonly ok: false;
    readonly error: ExtensionInvokeError;
    readonly audit?: ExtensionCapabilityAuditEntry;
};
/** The result of `hostContext.getScope`: the scope the host resolved for the contribution. */
export type ExtensionHostContextResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.host.context';
    readonly method: 'get-scope';
    readonly scope: ExtensionInvokeScope;
    readonly declaredScopes: readonly ('app' | 'branch' | 'project' | 'session')[];
};
```

### Declarations from `dist/constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_BROKER: {
    readonly CAPABILITY: {
        readonly HOST_CONTEXT: 'openwaggle.host.context';
        readonly STORAGE: 'openwaggle.storage';
        readonly STATE: 'openwaggle.state';
        readonly ACTIONS: 'openwaggle.actions';
        readonly SETTINGS: 'openwaggle.settings';
        readonly DOCS: 'openwaggle.docs';
        readonly RUNTIME: 'openwaggle.runtime';
        readonly RESOURCES: 'openwaggle.resources';
        readonly SQLITE: 'openwaggle.sqlite';
        readonly EMBEDDINGS: 'openwaggle.embeddings';
        /** `notifyChanged` from a frame; authorized by `contributions.memoryProviders`, not `capabilities`. */
        readonly MEMORY: 'openwaggle.memory';
    };
    readonly CAPABILITIES: readonly ("openwaggle.actions" | "openwaggle.docs" | "openwaggle.embeddings" | "openwaggle.host.context" | "openwaggle.memory" | "openwaggle.resources" | "openwaggle.runtime" | "openwaggle.settings" | "openwaggle.sqlite" | "openwaggle.state" | "openwaggle.storage")[];
    readonly CAPABILITY_METHODS: readonly [{
        readonly capability: "openwaggle.host.context";
        readonly methods: readonly ["get-scope"];
    }, {
        readonly capability: "openwaggle.storage";
        readonly methods: readonly ["get", "set", "delete", "list"];
    }, {
        readonly capability: "openwaggle.state";
        readonly methods: readonly ["get-state", "read-state"];
    }, {
        readonly capability: "openwaggle.actions";
        readonly methods: readonly ["select-project"];
    }, {
        readonly capability: "openwaggle.settings";
        readonly methods: readonly ["get-settings", "update-settings", "get-setting", "update-setting"];
    }, {
        readonly capability: "openwaggle.docs";
        readonly methods: readonly ["discover-docs", "resolve-docs-topic"];
    }, {
        readonly capability: "openwaggle.runtime";
        readonly methods: readonly ["register-contribution", "unregister-contribution"];
    }, {
        readonly capability: "openwaggle.resources";
        readonly methods: readonly ["list-resources", "publish-resource"];
    }, {
        readonly capability: "openwaggle.sqlite";
        readonly methods: readonly ["open", "query", "get", "run", "transaction", "migrate", "close"];
    }, {
        readonly capability: "openwaggle.embeddings";
        readonly methods: readonly ["info", "embed"];
    }];
    readonly METHOD: {
        readonly GET_SCOPE: 'get-scope';
        readonly GET: 'get';
        readonly SET: 'set';
        readonly DELETE: 'delete';
        readonly LIST: 'list';
        readonly GET_STATE: 'get-state';
        readonly READ_STATE: 'read-state';
        readonly SELECT_PROJECT: 'select-project';
        readonly GET_SETTINGS: 'get-settings';
        readonly UPDATE_SETTINGS: 'update-settings';
        readonly GET_SETTING: 'get-setting';
        readonly UPDATE_SETTING: 'update-setting';
        readonly DISCOVER_DOCS: 'discover-docs';
        readonly RESOLVE_DOCS_TOPIC: 'resolve-docs-topic';
        readonly REGISTER_CONTRIBUTION: 'register-contribution';
        readonly UNREGISTER_CONTRIBUTION: 'unregister-contribution';
        readonly LIST_RESOURCES: 'list-resources';
        readonly PUBLISH_RESOURCE: 'publish-resource';
        readonly OPEN: 'open';
        readonly QUERY: 'query';
        readonly RUN: 'run';
        readonly TRANSACTION: 'transaction';
        readonly MIGRATE: 'migrate';
        readonly CLOSE: 'close';
        readonly INFO: 'info';
        readonly EMBED: 'embed';
        readonly NOTIFY_CHANGED: 'notify-changed';
    };
    readonly METHODS: readonly ("close" | "delete" | "discover-docs" | "embed" | "get" | "get-scope" | "get-setting" | "get-settings" | "get-state" | "info" | "list" | "list-resources" | "migrate" | "notify-changed" | "open" | "publish-resource" | "query" | "read-state" | "register-contribution" | "resolve-docs-topic" | "run" | "select-project" | "set" | "transaction" | "unregister-contribution" | "update-setting" | "update-settings")[];
    readonly FAILURE_CODE: {
        readonly INVALID_INPUT: 'invalid-input';
        readonly INVALID_PAYLOAD: 'invalid-payload';
        readonly UNKNOWN_EXTENSION: 'unknown-extension';
        readonly DISABLED_EXTENSION: 'disabled-extension';
        readonly UNKNOWN_CONTRIBUTION: 'unknown-contribution';
        readonly UNDECLARED_CAPABILITY: 'undeclared-capability';
        readonly UNDECLARED_METHOD: 'undeclared-method';
        readonly UNDECLARED_SCOPE: 'undeclared-scope';
        readonly OUT_OF_SCOPE: 'out-of-scope';
        readonly UNSUPPORTED_CAPABILITY: 'unsupported-capability';
        readonly UNSUPPORTED_METHOD: 'unsupported-method';
        readonly HOST_ERROR: 'host-error';
        readonly TRANSPORT_FAILED: 'transport-failed';
    };
    readonly FAILURE_CODES: readonly ("disabled-extension" | "host-error" | "invalid-input" | "invalid-payload" | "out-of-scope" | "transport-failed" | "undeclared-capability" | "undeclared-method" | "undeclared-scope" | "unknown-contribution" | "unknown-extension" | "unsupported-capability" | "unsupported-method")[];
    readonly OUTCOME: {
        readonly SUCCEEDED: 'succeeded';
        readonly REJECTED: 'rejected';
    };
    readonly OUTCOMES: readonly ("rejected" | "succeeded")[];
    readonly STATE_SELECTOR: {
        readonly CURRENT_PROJECT: 'current-project';
        readonly CURRENT_SESSION: 'current-session';
        readonly CURRENT_BRANCH: 'current-branch';
        readonly RECENT_PROJECTS: 'recent-projects';
        readonly MODEL_PREFERENCES: 'model-preferences';
    };
    readonly STATE_SELECTORS: readonly ("current-branch" | "current-project" | "current-session" | "model-preferences" | "recent-projects")[];
    readonly SETTING_KEY: {
        readonly MODEL_PREFERENCES: 'model-preferences';
        readonly PROJECT_DISPLAY_NAME: 'project-display-name';
    };
    readonly SETTING_KEYS: readonly ("model-preferences" | "project-display-name")[];
};
export declare const OPENWAGGLE_EXTENSION: {
    readonly MANIFEST_FILE: 'openwaggle.extension.json';
    readonly SDK_VERSION: '0.1.0';
    readonly PROJECT_ROOT_SEGMENTS: readonly ['.openwaggle', 'extensions'];
    readonly GLOBAL_EXTENSIONS_DIR: 'extensions';
    readonly SCOPE: {
        readonly GLOBAL_KIND: 'global';
        readonly PROJECT_KIND: 'project';
        readonly GLOBAL_ID: 'global';
    };
    readonly LIMITS: {
        readonly ID_MAX_LENGTH: 96;
        readonly CONTRIBUTION_ID_MAX_LENGTH: 128;
        readonly NAME_MAX_LENGTH: 120;
        readonly DESCRIPTION_MAX_LENGTH: 2000;
        readonly RELATIVE_PATH_MAX_LENGTH: 260;
        readonly NETWORK_ORIGIN_MAX_LENGTH: 300;
        readonly RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH: 120;
        readonly BUILD_COMMAND_MAX_LENGTH: 500;
        readonly BUILD_LOG_MAX_LENGTH: 4000;
        readonly BUILD_COMMAND_TIMEOUT_MS: number;
    };
    readonly PATTERNS: {
        readonly WINDOWS_ABSOLUTE_PATH: RegExp;
        readonly ID: RegExp;
        readonly CONTRIBUTION_ID: RegExp;
        readonly SEMVER_VERSION: RegExp;
    };
    readonly PATH: {
        readonly NUL_CHARACTER: '\0';
        readonly POSIX_SEPARATOR: '/';
        readonly WINDOWS_SEPARATOR: '\\';
        readonly RELATIVE_PARENT_SEGMENT: '..';
        readonly CURRENT_DIRECTORY_SEGMENT: '.';
    };
    readonly RUNTIME_MODULE_PROTOCOL: {
        readonly MODULE_CONTEXT_SEGMENT: '__context__';
    };
    readonly CAPABILITY_SCOPES: readonly ['app', 'project', 'session', 'branch'];
    readonly CONTRIBUTION_FAMILY: {
        readonly COMMANDS: 'commands';
        readonly SLASH_COMMANDS: 'slashCommands';
        readonly ROUTES: 'routes';
        readonly SETTINGS_SECTIONS: 'settingsSections';
        readonly SIDE_PANELS: 'sidePanels';
        readonly DIALOGS: 'dialogs';
        readonly TRANSCRIPT_RENDERERS: 'transcriptRenderers';
        readonly TOOL_RENDERERS: 'toolRenderers';
        readonly CUSTOM_MESSAGE_RENDERERS: 'customMessageRenderers';
        readonly INTERACTION_RENDERERS: 'interactionRenderers';
        readonly STATUS_WIDGETS: 'statusWidgets';
        readonly SESSION_SUMMARY_SECTIONS: 'sessionSummarySections';
    };
    readonly CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands", "routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets", "sessionSummarySections"];
    readonly COMMAND_CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands"];
    readonly CONTRIBUTION_RUNTIME: {
        readonly FEDERATED_MODULE: 'federated-module';
        readonly TRUSTED_RENDERER: 'trusted-renderer';
    };
    readonly CONTRIBUTION_RUNTIMES: readonly ("federated-module" | "trusted-renderer")[];
    readonly EXECUTION_PLACEMENT: {
        readonly HOST_RENDERER: 'host-renderer';
        readonly FRAME: 'frame';
    };
    readonly EXECUTION_PLACEMENTS: readonly ("frame" | "host-renderer")[];
    readonly STORAGE: {
        readonly KIND: {
            readonly STATE: 'state';
            readonly CONFIG: 'config';
        };
        readonly KINDS: readonly ("config" | "state")[];
        readonly SCOPE: {
            readonly GLOBAL_KIND: 'global';
            readonly PROJECT_KIND: 'project';
            readonly GLOBAL_ID: 'global';
        };
        readonly SCOPE_KINDS: readonly ("global" | "project")[];
        readonly KEY_MAX_LENGTH: 160;
    };
    readonly ENTRY_CONTRIBUTION_FAMILIES: readonly ["routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly SLOT_CONTRIBUTION_FAMILIES: readonly ["settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly INSTALL_SOURCE: {
        readonly PREBUILT: 'prebuilt';
        readonly LOCAL_BUILD: 'local-build';
    };
    readonly INSTALL_SOURCES: readonly ("local-build" | "prebuilt")[];
    readonly RUNTIME_REQUIREMENT_TYPE: {
        readonly BINARY: 'binary';
        readonly COMMAND: 'command';
    };
    readonly RUNTIME_REQUIREMENT_TYPES: readonly ("binary" | "command")[];
    readonly MEMORY_PROVIDER: {
        readonly STORAGE_KIND: {
            readonly LOCAL: 'local';
            readonly CLOUD: 'cloud';
        };
        readonly STORAGE_KINDS: readonly ("cloud" | "local")[];
        readonly SCOPE: {
            readonly PERSONAL: 'personal';
            readonly PROJECT: 'project';
        };
        readonly SCOPES: readonly ("personal" | "project")[];
    };
    readonly NETWORK_ACCESS_MODE: {
        readonly BROKERED: 'brokered';
        readonly RESTRICTED: 'restricted';
        readonly DIRECT: 'direct';
    };
    readonly NETWORK_ACCESS_MODES: readonly ("brokered" | "direct" | "restricted")[];
};
```

### Declarations from `dist/context.d.ts`

```ts
import type { ExtensionBrokerSdk } from './sdk-types.js';
import type { JsonValue } from './json.js';
import { type OpenWaggleExtensionSyntaxSdk } from './syntax.js';
import { createOpenWaggleExtensionTheme, extensionThemeCssVariableEntries, type OpenWaggleExtensionTheme } from './theme.js';
import type { ExtensionContributionRegistryEntry } from './types.js';
import { createOpenWaggleExtensionUiStylesheet, OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, openWaggleExtensionClassName } from './ui.js';
export interface OpenWaggleExtensionSurfaceContext {
    readonly extension: {
        readonly id: string;
        readonly name: string;
        readonly version: string;
    };
    readonly contribution: {
        readonly id: string;
        readonly title: string;
        readonly family: string;
    };
    readonly surface: {
        readonly family: string;
        readonly execution: string;
        readonly payload?: JsonValue;
    };
    readonly packagePath: string;
    readonly projectPaths: readonly string[];
    /** Present when the host resolved this surface for a specific Session. */
    readonly sessionId?: string;
    readonly theme: OpenWaggleExtensionTheme;
}
export interface OpenWaggleExtensionSurfaceSdk {
    readonly sendAction: (actionId: string, payload?: JsonValue) => Promise<void>;
    readonly respondInteraction: (value: JsonValue | null) => Promise<void>;
    readonly syntax: OpenWaggleExtensionSyntaxSdk;
}
export type OpenWaggleExtensionSdk = ExtensionBrokerSdk & {
    readonly surface: OpenWaggleExtensionSurfaceSdk;
};
export interface OpenWaggleExtensionSharedModules {
    readonly sdk: {
        readonly openWaggleVersion: string;
    };
    readonly theme: {
        readonly current: OpenWaggleExtensionTheme;
        readonly createTheme: typeof createOpenWaggleExtensionTheme;
        readonly cssVariableEntries: typeof extensionThemeCssVariableEntries;
    };
    readonly ui: {
        readonly classNames: typeof OPENWAGGLE_EXTENSION_UI_CLASS_NAMES;
        readonly attributes: typeof OPENWAGGLE_EXTENSION_UI_ATTRIBUTES;
        readonly className: typeof openWaggleExtensionClassName;
        readonly createStylesheet: typeof createOpenWaggleExtensionUiStylesheet;
    };
}
export interface OpenWaggleExtensionMountContext extends OpenWaggleExtensionSurfaceContext {
    readonly root: HTMLElement;
    readonly sdk: OpenWaggleExtensionSdk;
    readonly modules: OpenWaggleExtensionSharedModules;
}
export type OpenWaggleExtensionMountCleanup = () => void;
export type OpenWaggleExtensionMountResult = undefined | OpenWaggleExtensionMountCleanup;
export interface OpenWaggleFederatedModule {
    readonly mount: (context: OpenWaggleExtensionMountContext) => OpenWaggleExtensionMountResult | Promise<OpenWaggleExtensionMountResult>;
}
export interface CreateOpenWaggleExtensionSurfaceContextInput {
    readonly entry: ExtensionContributionRegistryEntry;
    readonly surfacePayload?: JsonValue;
    readonly theme?: OpenWaggleExtensionTheme;
}
export declare function createNoopExtensionSurfaceSdk(): OpenWaggleExtensionSurfaceSdk;
export declare function createOpenWaggleExtensionSharedModules(theme?: OpenWaggleExtensionTheme): OpenWaggleExtensionSharedModules;
export declare function createOpenWaggleExtensionSurfaceContext(input: CreateOpenWaggleExtensionSurfaceContextInput): OpenWaggleExtensionSurfaceContext;
```

### Declarations from `dist/sdk-types.d.ts`

```ts
import type { ExtensionEmbeddingsSdk } from './embeddings.js';
import type { JsonValue } from './json.js';
import type { ExtensionMemoryNotifierSdk, ExtensionMemorySdk } from './memory.js';
import type { ExtensionSqliteSdk } from './sqlite.js';
import type { ExtensionActionSelectProjectResult, ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, ExtensionInvokeFailure, ExtensionInvokeInput, ExtensionInvokeResult, ExtensionInvokeScope, ExtensionInvokeSuccess, ExtensionModelPreferencesSettingsPatch, ExtensionRuntimeRegisterContributionPayload, ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionPayload, ExtensionRuntimeUnregisterContributionResult, ExtensionSessionResourcePublishPayload, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListPayload, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdatePayload, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './types.js';
export type ExtensionOperationSuccess<TValue> = ExtensionInvokeSuccess<TValue>;
export type ExtensionStorageGetOperationResult = ExtensionOperationSuccess<ExtensionStorageGetResult> | ExtensionInvokeFailure;
export type ExtensionStorageSetOperationResult = ExtensionOperationSuccess<ExtensionStorageSetResult> | ExtensionInvokeFailure;
export type ExtensionStorageDeleteOperationResult = ExtensionOperationSuccess<ExtensionStorageDeleteResult> | ExtensionInvokeFailure;
export type ExtensionStorageListOperationResult = ExtensionOperationSuccess<ExtensionStorageListResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeRegisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeRegisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeUnregisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeUnregisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionStateReadOperationResult = ExtensionOperationSuccess<ExtensionStateReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentProjectReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentProjectReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentSessionReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentSessionReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentBranchReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentBranchReadResult> | ExtensionInvokeFailure;
export type ExtensionStateRecentProjectsReadOperationResult = ExtensionOperationSuccess<ExtensionStateRecentProjectsReadResult> | ExtensionInvokeFailure;
export type ExtensionStateModelPreferencesReadOperationResult = ExtensionOperationSuccess<ExtensionStateModelPreferencesReadResult> | ExtensionInvokeFailure;
export type ExtensionSelectProjectOperationResult = ExtensionOperationSuccess<ExtensionActionSelectProjectResult> | ExtensionInvokeFailure;
export type ExtensionDocsDiscoverOperationResult = ExtensionOperationSuccess<ExtensionDocsDiscoverResult> | ExtensionInvokeFailure;
export type ExtensionDocsResolveTopicOperationResult = ExtensionOperationSuccess<ExtensionDocsResolveTopicResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetSettingResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateSettingResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcesListOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcesListResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcePublishOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcePublishResult> | ExtensionInvokeFailure;
export interface ExtensionSdkIdentity {
    readonly extensionId: string;
    readonly contributionId: string;
}
export interface ExtensionSdkInvokeRequest {
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
}
export type ExtensionBrokerTransport = (input: ExtensionInvokeInput) => Promise<ExtensionInvokeResult>;
export type ExtensionSdkInvoke = (request: ExtensionSdkInvokeRequest) => Promise<ExtensionInvokeResult>;
export interface ExtensionStorageScopeSdk {
    readonly get: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageGetResult>>;
    readonly set: (scope: ExtensionInvokeScope, key: string, value: JsonValue) => Promise<ExtensionInvokeResult<ExtensionStorageSetResult>>;
    readonly delete: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageDeleteResult>>;
    readonly list: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStorageListResult>>;
}
export interface ExtensionPackageStorageKindSdk {
    readonly global: ExtensionStorageScopeSdk;
    readonly project: ExtensionStorageScopeSdk;
}
export interface ExtensionPackageStorageSdk {
    readonly packageState: ExtensionPackageStorageKindSdk;
    readonly packageConfig: ExtensionPackageStorageKindSdk;
}
export interface ExtensionOpenWaggleStateSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateReadResult>>;
    readonly readCurrentProject: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentProjectReadResult>>;
    readonly readCurrentSession: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentSessionReadResult>>;
    readonly readCurrentBranch: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentBranchReadResult>>;
    readonly readRecentProjects: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateRecentProjectsReadResult>>;
    readonly readModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateModelPreferencesReadResult>>;
}
export interface ExtensionOpenWaggleSettingsSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetResult>>;
    readonly getModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly updateModelPreferences: (scope: ExtensionInvokeScope, value: ExtensionModelPreferencesSettingsPatch) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly getProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly setProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string, value: string | null) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly update: (scope: ExtensionInvokeScope, settings: ExtensionSettingsUpdatePayload) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateResult>>;
}
/** What the folder dialog of `openWaggle.actions.chooseFolder` shows. */
export interface ExtensionChooseFolderInput {
    /** The title, up to 200 characters, shown as `<Extension> (<id>): <title>`. */
    readonly title?: string;
    /** The folder the dialog opens in, up to 4,096 characters. */
    readonly defaultPath?: string;
}
/** The folder the person chose. */
export interface ExtensionChosenFolder {
    readonly path: string;
}
export interface ExtensionOpenWaggleSdk {
    readonly state: ExtensionOpenWaggleStateSdk;
    readonly actions: {
        readonly selectProject: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionActionSelectProjectResult>>;
        readonly openExternal: (url: string) => Promise<void>;
        /**
         * Opens the window's folder dialog, which can make a new folder. `null` on cancel, while another
         * folder dialog is open, for input it cannot read, and under automation (no dialog opens). A
         * frame only: a `trusted.main` module has no window and gets an error.
         */
        readonly chooseFolder: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
    };
    readonly settings: ExtensionOpenWaggleSettingsSdk;
    readonly docs: {
        readonly discover: (scope: ExtensionInvokeScope, input?: ExtensionDocsDiscoverPayload) => Promise<ExtensionInvokeResult<ExtensionDocsDiscoverResult>>;
        readonly resolveTopic: (scope: ExtensionInvokeScope, input: ExtensionDocsResolveTopicPayload) => Promise<ExtensionInvokeResult<ExtensionDocsResolveTopicResult>>;
    };
    readonly resources: ExtensionOpenWaggleResourcesSdk;
}
export type ExtensionSessionInvokeScope = Extract<ExtensionInvokeScope, {
    readonly kind: 'session';
}>;
export interface ExtensionOpenWaggleResourcesSdk {
    readonly list: (scope: ExtensionSessionInvokeScope, input?: ExtensionSessionResourcesListPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcesListResult>>;
    readonly publish: (scope: ExtensionSessionInvokeScope, resource: ExtensionSessionResourcePublishPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcePublishResult>>;
}
/** @deprecated Use {@link ExtensionOpenWaggleResourcesSdk}. */
export type ExtensionOpenWaggleSessionResourcesSdk = ExtensionOpenWaggleResourcesSdk;
export interface ExtensionRuntimeContributionSdk {
    readonly registerContribution: (scope: ExtensionInvokeScope, registration: ExtensionRuntimeRegisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeRegisterContributionResult>>;
    readonly unregisterContribution: (scope: ExtensionInvokeScope, unregistration: ExtensionRuntimeUnregisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeUnregisterContributionResult>>;
}
interface ExtensionBrokerSdkCapabilities {
    readonly invoke: ExtensionSdkInvoke;
    readonly hostContext: {
        readonly getScope: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult>;
    };
    readonly storage: ExtensionPackageStorageSdk;
    readonly openWaggle: ExtensionOpenWaggleSdk;
    readonly runtime: ExtensionRuntimeContributionSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.sqlite` capability (ADR 0097). Typed
     * optional because an extension can run on a Host older than the one it was built against, and
     * the capability is opt-in: check it before use, or declare `openwaggle.sqlite` in `capabilities`
     * and read the `ExtensionCapabilityError` an older Host answers with.
     */
    readonly sqlite?: ExtensionSqliteSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.embeddings` capability (ADR 0097). Typed
     * optional for the same reason as `sqlite`: an older Host does not have it.
     */
    readonly embeddings?: ExtensionEmbeddingsSdk;
}
/** The broker SDK a frame (`context.sdk` in a federated module) gets. */
export interface ExtensionBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /** `notifyChanged` only; registering a provider is for the `trusted.main` module (ADR 0097). */
    readonly memory: ExtensionMemoryNotifierSdk;
}
/** The broker SDK a `trusted.main` module gets (`context.sdk` in `activate`). */
export interface ExtensionMainBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /**
     * Present on hosts that support extension Memory providers (ADR 0097). Typed optional because an
     * extension can run on a Host older than the one it was built against, which has no Memory
     * providers; check it before `registerProvider`. A frame's `memory` is always there, since a
     * frame is served by the Host it runs against.
     */
    readonly memory?: ExtensionMemorySdk;
}
export interface CreateOpenWaggleSdkOptions {
    readonly openExternal?: (url: string) => Promise<void>;
    readonly chooseFolder?: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
}
export {};
```

### Declarations from `dist/embeddings.d.ts`

```ts
/**
 * Opt-in Host-managed local embeddings capability (`openwaggle.embeddings`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.embeddings` in `openwaggle.extension.json` and call
 * `context.sdk.embeddings?.info()` / `embed(...)` to share OpenWaggle's local embedding model
 * instead of bundling duplicate model weights.
 */
export type ExtensionEmbeddingsUnavailableState = 'missing' | 'downloading' | 'offline' | 'failed';
export interface ExtensionEmbeddingsUnavailable {
    readonly available: false;
    readonly state: ExtensionEmbeddingsUnavailableState;
    readonly message?: string;
}
export interface ExtensionEmbeddingsAvailableInfo {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
}
export type ExtensionEmbeddingsInfo = ExtensionEmbeddingsAvailableInfo | ExtensionEmbeddingsUnavailable;
export type ExtensionEmbeddingsPurpose = 'query' | 'passage';
export interface ExtensionEmbeddingsEmbedRequest {
    readonly texts: readonly string[];
    readonly purpose: ExtensionEmbeddingsPurpose;
}
export interface ExtensionEmbeddingsAvailableResult {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
}
export type ExtensionEmbeddingsEmbedResult = ExtensionEmbeddingsAvailableResult | ExtensionEmbeddingsUnavailable;
export interface ExtensionEmbeddingsSdk {
    /** Report whether the Host local embedding model is ready or why it is currently unavailable. */
    readonly info: () => Promise<ExtensionEmbeddingsInfo>;
    /** Embed one or more strings for retrieval (`'query'`) or indexing (`'passage'`). */
    readonly embed: (request: ExtensionEmbeddingsEmbedRequest) => Promise<ExtensionEmbeddingsEmbedResult>;
}
```

### Declarations from `dist/memory.d.ts`

```ts
/**
 * Memory provider contract for OpenWaggle extensions (ADR 0097).
 *
 * Extensions register Memory providers dynamically at run time from their `trusted.main` module
 * through `context.sdk.memory.registerProvider(...)`, and may also declare static metadata under
 * `contributions.memoryProviders` in `openwaggle.extension.json`. All operations use plain async
 * TypeScript functions with no Effect dependency.
 */
export type MemoryProviderStorageKind = 'local' | 'cloud';
export type MemoryProviderScopeKind = 'personal' | 'project';
export type MemoryProviderScope = {
    readonly kind: 'personal';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type MemoryNoteLoadKind = 'always' | 'on-demand';
export type MemoryNoteAuthor = 'agent' | 'user';
export type MemoryNoteExpiryFilter = 'current' | 'expired' | 'all';
/**
 * A Note returned by a Memory provider. Only `id` and `text` are required; OpenWaggle fills
 * sensible defaults for omitted fields (such as `load: 'on-demand'`).
 */
export interface MemoryProviderReadNote {
    /** Provider-owned non-empty string identifier for this note. */
    readonly id: string;
    /** One-line note text shown to the agent and in the Memory page. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or only on search. Defaults to `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note, when known. */
    readonly sourceSessionId?: string;
    /** External source label (for example an imported file or vault path). */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt?: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt?: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy?: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
    /** Marks an individual note as read-only even when served by a read-write provider. */
    readonly readOnly?: true;
    /** Optional provider folder or grouping label shown in the Memory page. */
    readonly folder?: string;
    /**
     * Optional link that opens the source note: an `https:` link opens in the user's browser. A link
     * with a scheme the manifest declares in `openUrlSchemes` (`obsidian://open?vault=…&file=…`)
     * opens in the app that handles it, once the user allows that scheme for this extension. Any
     * other scheme is dropped, and the note shows no link.
     */
    readonly openUrl?: string;
}
/** A Note passed by OpenWaggle when saving to a read-write Memory provider. */
export interface MemoryProviderWriteNote {
    /** Note ID chosen by OpenWaggle, or an existing provider ID when updating a note in place. */
    readonly id: string;
    /** One-line note text. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or is searched on demand. */
    readonly load: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note; omitted for notes written in Settings. */
    readonly sourceSessionId?: string;
    /** External source label preserved across imports or migrations. */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
}
export interface MemoryProviderListNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Filter by load kind; omitted lists both `'always'` and `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Filter by expiry; defaults to `'current'` (excludes expired notes). */
    readonly expiry?: MemoryNoteExpiryFilter;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderListNotesResult {
    readonly notes: readonly MemoryProviderReadNote[];
}
export interface MemoryProviderSearchNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Search words, already scrubbed of secrets by OpenWaggle. */
    readonly query: string;
    /** Maximum number of results to return. */
    readonly limit?: number;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSearchResult {
    readonly note: MemoryProviderReadNote;
    /** Provider-specific relevance score (higher is more relevant). */
    readonly score?: number;
    /** Optional matching excerpt or passage for long documents such as vault notes. */
    readonly passage?: string;
}
export interface MemoryProviderSearchNotesResult {
    readonly results: readonly MemoryProviderSearchResult[];
}
export interface MemoryProviderSaveNoteRequest {
    readonly scope: MemoryProviderScope;
    /** Added when its ID is new; full replace when the scope already holds a note with that ID. */
    readonly note: MemoryProviderWriteNote;
    /** Note IDs this save replaces or merges, removed in the same operation. */
    readonly replaces?: readonly string[];
    /** Previous scope when moving a note between scopes (for example Project to Personal). */
    readonly movedFrom?: MemoryProviderScope;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSaveNoteResult {
    readonly note: MemoryProviderReadNote;
    /** The IDs from `replaces` that existed in the scope and were removed. */
    readonly replaced: readonly string[];
}
export interface MemoryProviderDeleteNotesRequest {
    readonly scope: MemoryProviderScope;
    readonly ids: readonly string[];
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderDeleteNotesResult {
    /** The IDs from `ids` that existed in the scope and were removed. */
    readonly deleted: readonly string[];
}
export interface MemoryProviderListBySourceSessionRequest {
    readonly sourceSessionId: string;
    /** Optional scope filter; omitted searches every scope the provider holds. */
    readonly scope?: MemoryProviderScope;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderScopedNote {
    readonly scope: MemoryProviderScope;
    readonly note: MemoryProviderReadNote;
}
export interface MemoryProviderListBySourceSessionResult {
    readonly notes: readonly MemoryProviderScopedNote[];
}
export interface MemoryProviderSetLoadRequest {
    readonly scope: MemoryProviderScope;
    readonly id: string;
    readonly load: MemoryNoteLoadKind;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export type MemoryProviderStatus = {
    readonly state: 'ready';
} | {
    readonly state: 'needs-setup';
    readonly message: string;
} | {
    readonly state: 'unavailable';
    readonly message: string;
};
export interface MemoryProviderBaseDefinition {
    /** Stable provider ID within the extension; matches `contributions.memoryProviders[].id` if declared. */
    readonly id: string;
    /** Display name shown in Settings > Memory and provider badges. */
    readonly name: string;
    /** Short description shown in Settings > Memory. */
    readonly description?: string;
    /** Whether the provider stores notes locally or in a cloud service. */
    readonly storageKind: MemoryProviderStorageKind;
    /** Memory scopes supported by this provider (`'personal'`, `'project'`, or both). */
    readonly scopes: readonly MemoryProviderScopeKind[];
    /** Optional settings section contribution ID from this extension to link from Settings > Memory. */
    readonly settingsSectionId?: string;
    /** List notes in a scope. */
    readonly list: (request: MemoryProviderListNotesRequest) => Promise<MemoryProviderListNotesResult>;
    /** Search notes in a scope, best match first, leaving out expired notes. */
    readonly search: (request: MemoryProviderSearchNotesRequest) => Promise<MemoryProviderSearchNotesResult>;
    /**
     * Optional: list notes saved from a specific Session. When omitted, OpenWaggle falls back to
     * scanning `list` across active scopes.
     */
    readonly listBySourceSession?: (request: MemoryProviderListBySourceSessionRequest) => Promise<MemoryProviderListBySourceSessionResult>;
    /**
     * Optional: pin or unpin a note. When omitted, read-only or not, OpenWaggle stores pins
     * host-side and never rewrites the note through `save` to pin it. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user reads.
     */
    readonly setLoad?: (request: MemoryProviderSetLoadRequest) => Promise<void>;
    /**
     * Optional: report whether the provider is ready, needs setup, or is unavailable. When omitted,
     * OpenWaggle treats the provider as ready until an operation fails.
     */
    readonly getStatus?: () => Promise<MemoryProviderStatus>;
}
export interface ReadOnlyMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly: true;
    readonly save?: never;
    readonly delete?: never;
}
export interface ReadWriteMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly?: false;
    /**
     * Add a note, or full-replace an existing note with the same ID, and atomically remove `replaces`.
     * Throw a `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly save: (request: MemoryProviderSaveNoteRequest) => Promise<MemoryProviderSaveNoteResult>;
    /**
     * Delete notes by ID from a scope. Missing IDs are omitted from `deleted`. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly delete: (request: MemoryProviderDeleteNotesRequest) => Promise<MemoryProviderDeleteNotesResult>;
}
export type MemoryProviderDefinition = ReadOnlyMemoryProviderDefinition | ReadWriteMemoryProviderDefinition;
/** Runtime Memory namespace passed on `context.sdk.memory` to `trusted.main` extensions. */
export interface ExtensionMemorySdk {
    /**
     * Register a Memory provider for this extension. Returns an unsubscribe function; calling it
     * (or deactivating the extension) unregisters the provider.
     */
    readonly registerProvider: (definition: MemoryProviderDefinition) => () => void;
    /**
     * Tell OpenWaggle that notes changed outside a tool call (for example from a file watcher), so
     * Settings > Memory reads its providers and notes again. An open Session sees the new notes at
     * its next Run or search; the notes loaded at its start do not change. Omit `providerId` to
     * notify for every provider registered by this extension.
     */
    readonly notifyChanged: (providerId?: string) => void;
}
/**
 * `context.sdk.memory` in a frame (a settings section, side panel or any other contribution that
 * runs in the window). A frame cannot register a provider, but it can tell OpenWaggle that notes
 * changed, for example after a settings action edited them.
 */
export interface ExtensionMemoryNotifierSdk {
    /**
     * Tell OpenWaggle that this extension's notes changed, so active views and open Sessions can
     * refresh. Omit `providerId` to notify for every provider this extension registered. It reaches
     * only this extension's own providers, so no other extension's `providerId` can be named.
     *
     * Allowed for any extension whose manifest declares `contributions.memoryProviders`, with no
     * `capabilities` entry. For any other extension it throws `ExtensionCapabilityError` with the
     * code `undeclared-capability`. Resolves once the Host has accepted the call; a provider that
     * is not running yet is skipped.
     */
    readonly notifyChanged: (providerId?: string) => Promise<void>;
}
/**
 * Returns a Memory provider definition unchanged, preserving its exact read-only or read-write
 * type and checking its shape at compile time.
 */
export declare function defineMemoryProvider<const TProvider extends MemoryProviderDefinition>(provider: TProvider): TProvider;
```

### Declarations from `dist/sqlite.d.ts`

```ts
/**
 * Opt-in Host-managed SQLite capability (`openwaggle.sqlite`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.sqlite` in `openwaggle.extension.json` and call
 * `context.sdk.sqlite?.open(name)` to get an isolated database without bundling native addons.
 */
/** Scalar value accepted as a SQLite bind parameter or returned in a query row. */
export type ExtensionSqliteValue = string | number | boolean | null | Uint8Array;
/** Positional or named SQLite bind parameters. */
export type ExtensionSqliteParams = readonly ExtensionSqliteValue[] | Readonly<Record<string, ExtensionSqliteValue>>;
/** Default row shape returned by `query` and `get` when no explicit `Row` type is supplied. */
export type ExtensionSqliteRow = Readonly<Record<string, ExtensionSqliteValue>>;
export interface ExtensionSqliteStatement {
    readonly sql: string;
    readonly params?: ExtensionSqliteParams;
}
export interface ExtensionSqliteRunResult {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
}
export interface ExtensionSqliteMigration {
    /** Positive integer version applied once in ascending order per database. */
    readonly version: number;
    /** Optional human-readable migration name. */
    readonly name?: string;
    /** One or more SQL statements executed atomically for this version. */
    readonly sql: string | readonly string[];
}
export interface ExtensionSqliteMigrateResult {
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
}
export interface ExtensionSqliteDatabase {
    /** The logical database name passed to `sdk.sqlite.open(name)`. */
    readonly name: string;
    /** Run a SELECT-style query and return every matching row. */
    readonly query: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<readonly Row[]>;
    /** Run a SELECT-style query and return the first matching row, or `undefined` when empty. */
    readonly get: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<Row | undefined>;
    /** Execute one write statement (INSERT, UPDATE, DELETE, DDL). */
    readonly run: (sql: string, params?: ExtensionSqliteParams) => Promise<ExtensionSqliteRunResult>;
    /** Execute a sequence of statements inside one atomic transaction. */
    readonly transaction: (statements: readonly ExtensionSqliteStatement[]) => Promise<readonly ExtensionSqliteRunResult[]>;
    /** Apply any pending numbered schema migrations atomically in ascending version order. */
    readonly migrate: (migrations: readonly ExtensionSqliteMigration[]) => Promise<ExtensionSqliteMigrateResult>;
    /** Close this database handle and release Host resources. */
    readonly close: () => Promise<void>;
}
export interface ExtensionSqliteSdk {
    /**
     * Open or create an extension-scoped SQLite database managed by the OpenWaggle Host.
     * `name` must be a simple identifier of at most 64 characters (letters, digits, `.`, `_`, `-`,
     * starting with a letter or digit) whose part before the first dot is not a name Windows
     * reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).
     */
    readonly open: (name: string) => Promise<ExtensionSqliteDatabase>;
}
```

### Declarations from `dist/types.d.ts`

```ts
export type * from './contribution-types.js';
export type * from './core-types.js';
export type * from './embeddings.js';
export type * from './generated/host-capabilities.js';
export type * from './main-runtime.js';
export type * from './memory.js';
export type * from './openwaggle-types.js';
export type * from './registry-types.js';
export type * from './runtime-types.js';
export type * from './sqlite.js';
export type * from './storage-types.js';
export type * from './validation-types.js';
```

### Declarations from `dist/contribution-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION } from './constants.js';
import type { ExtensionContributionRegistration, ExtensionContributionUnregistration } from './generated/manifest.js';
export type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement, ExtensionInstallSource, } from './generated/manifest.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionNetworkAccessMode = ConstantValue<typeof OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE>;
export type ExtensionRuntimeRegisterContributionPayload = ExtensionContributionRegistration;
export type ExtensionRuntimeUnregisterContributionPayload = ExtensionContributionUnregistration;
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/core-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionCapabilityAuditEntry, ExtensionInvokeFailure } from './generated/broker.js';
export type { ExtensionCapabilityAuditEntry, ExtensionHostContextResult, ExtensionInvokeError, ExtensionInvokeFailure, ExtensionInvokeFailureCode, ExtensionInvokeInput, ExtensionInvokeOutcome, ExtensionInvokeScope, } from './generated/broker.js';
export type { ExtensionInvokeSuccessValue } from './generated/broker-result.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionBrokerCapability = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY>;
export type ExtensionBrokerMethod = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.METHOD>;
export type ExtensionStateSelector = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.STATE_SELECTOR>;
export type ExtensionSettingsKey = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY>;
/**
 * A broker success whose value one operation's decoder has narrowed. The default is a value not
 * decoded yet.
 */
export interface ExtensionInvokeSuccess<TValue = unknown> {
    readonly ok: true;
    readonly value: TValue;
    readonly audit: ExtensionCapabilityAuditEntry;
}
export type ExtensionInvokeResult<TValue = unknown> = ExtensionInvokeSuccess<TValue> | ExtensionInvokeFailure;
```

### Declarations from `dist/generated/broker-result.d.ts`

```ts
import type { ExtensionHostContextResult } from './broker.js';
import type { ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicResult } from './docs.js';
import type { ExtensionEmbeddingsEmbedBrokerResult, ExtensionEmbeddingsInfoBrokerResult, ExtensionMemoryNotifyChangedBrokerResult, ExtensionSqliteCloseBrokerResult, ExtensionSqliteGetBrokerResult, ExtensionSqliteMigrateBrokerResult, ExtensionSqliteOpenBrokerResult, ExtensionSqliteQueryBrokerResult, ExtensionSqliteRunBrokerResult, ExtensionSqliteTransactionBrokerResult } from './host-capabilities.js';
import type { ExtensionActionSelectProjectResult, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult } from './openwaggle.js';
import type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './storage.js';
/** Every result value the broker returns, one per capability method. */
export type ExtensionInvokeSuccessValue = ExtensionActionSelectProjectResult | ExtensionDocsDiscoverResult | ExtensionDocsResolveTopicResult | ExtensionEmbeddingsEmbedBrokerResult | ExtensionEmbeddingsInfoBrokerResult | ExtensionHostContextResult | ExtensionMemoryNotifyChangedBrokerResult | ExtensionRuntimeRegisterContributionResult | ExtensionRuntimeUnregisterContributionResult | ExtensionSessionResourcePublishResult | ExtensionSessionResourcesListResult | ExtensionSettingsGetResult | ExtensionSettingsGetSettingResult | ExtensionSettingsUpdateResult | ExtensionSettingsUpdateSettingResult | ExtensionSqliteCloseBrokerResult | ExtensionSqliteGetBrokerResult | ExtensionSqliteMigrateBrokerResult | ExtensionSqliteOpenBrokerResult | ExtensionSqliteQueryBrokerResult | ExtensionSqliteRunBrokerResult | ExtensionSqliteTransactionBrokerResult | ExtensionStateCurrentBranchReadResult | ExtensionStateCurrentProjectReadResult | ExtensionStateCurrentSessionReadResult | ExtensionStateModelPreferencesReadResult | ExtensionStateReadResult | ExtensionStateRecentProjectsReadResult | ExtensionStorageDeleteResult | ExtensionStorageGetResult | ExtensionStorageListResult | ExtensionStorageSetResult;
```

### Declarations from `dist/generated/docs.d.ts`

```ts
export type ExtensionDocsDiscoverPayload = {
    readonly projectPaths?: readonly string[];
    readonly includeExtensions?: boolean;
};
export type ExtensionDocsResolveTopicPayload = {
    readonly topic: string;
};
export type ExtensionDocsDiscoverResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'discover-docs';
    readonly docs: ExtensionDocsDiscoveryView;
};
export type ExtensionDocsResolveTopicResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'resolve-docs-topic';
    readonly resolvedTopic: FirstPartyDocsTopicSummary | null;
};
export type ExtensionDocsDiscoveryView = {
    readonly generatedAt: string;
    readonly bundlePath: string;
    readonly firstPartyTopics: readonly FirstPartyDocsTopicSummary[];
    readonly extensionTopics: readonly {
        readonly topic: string;
        readonly localTopic: string;
        readonly title: string;
        readonly description?: string;
        readonly path: string;
        readonly aliases: readonly string[];
        readonly keywords: readonly string[];
        readonly contentHash: string | null;
        readonly provenance: {
            readonly extensionId: string;
            readonly extensionName: string | null;
            readonly extensionVersion: string | null;
            readonly scope: {
                readonly kind: 'global' | 'project';
                readonly label: string;
                readonly projectPath?: string;
            };
            readonly packagePath: string;
            readonly manifestPath: string;
            readonly path: string;
            readonly packageContentHash: string | null;
            readonly trust: 'trusted' | 'unknown' | 'untrusted';
            readonly lifecycle: 'disabled' | 'enabled' | 'unavailable';
        };
        readonly diagnostics: readonly {
            readonly severity: 'error' | 'warning';
            readonly code: string;
            readonly message: string;
            readonly path?: string;
        }[];
    }[];
    readonly diagnostics: readonly {
        readonly severity: 'error' | 'warning';
        readonly code: string;
        readonly message: string;
        readonly path?: string;
    }[];
};
export type FirstPartyDocsTopicSummary = {
    readonly topic: string;
    readonly source: 'openwaggle' | 'pi';
    readonly group: string;
    readonly title: string;
    readonly description?: string;
    readonly section?: string;
    readonly order: number;
    readonly path: string;
    readonly bundlePath: string;
    readonly sourcePath: string;
    readonly aliases: readonly string[];
    readonly keywords: readonly string[];
    readonly contentHash: string;
};
```

### Declarations from `dist/generated/host-capabilities.d.ts`

```ts
/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'open';
    readonly name: string;
};
/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'query';
    readonly rows: readonly Readonly<Record<string, Uint8Array | boolean | number | string | null>>[];
};
/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'get';
    readonly row: Readonly<Record<string, Uint8Array | boolean | number | string | null>> | null;
};
/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'run';
};
/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'transaction';
    readonly results: readonly {
        readonly changes: number;
        readonly lastInsertRowid: number | string | null;
    }[];
};
/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'migrate';
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
};
/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'close';
    readonly closed: true;
};
/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
};
/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
};
/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.memory';
    readonly method: 'notify-changed';
    readonly notified: true;
};
```

### Declarations from `dist/generated/openwaggle.d.ts`

```ts
import type { ExtensionInvokeScope } from './broker.js';
export type ExtensionModelPrefs = {
    readonly selectedModel: string;
    readonly favoriteModels: readonly string[];
    readonly enabledModels: readonly string[];
    readonly thinkingLevel: string;
};
export type ExtensionProjectView = {
    readonly projectPath: string;
    readonly displayName: string | null;
    readonly active: boolean;
};
export type ExtensionSessionView = {
    readonly sessionId: string;
    readonly title: string;
    readonly projectPath: string | null;
};
export type ExtensionBranchView = {
    readonly branchId: string;
    readonly sessionId: string;
    readonly name: string;
    readonly main: boolean;
    readonly archived: boolean;
};
export type ExtensionStateReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'get-state';
    readonly scope: ExtensionInvokeScope;
    readonly activeProjectPath: string | null;
    readonly currentProject: ExtensionProjectView | null;
    readonly currentSession: ExtensionSessionView | null;
    readonly currentBranch: ExtensionBranchView | null;
    readonly recentProjects: readonly string[];
    readonly modelPreferences: ExtensionModelPrefs;
};
export type ExtensionStateCurrentProjectReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly projectPath: string;
        readonly displayName: string | null;
        readonly active: boolean;
    } | null;
};
export type ExtensionStateCurrentSessionReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly sessionId: string;
        readonly title: string;
        readonly projectPath: string | null;
    } | null;
};
export type ExtensionStateCurrentBranchReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly branchId: string;
        readonly sessionId: string;
        readonly name: string;
        readonly main: boolean;
        readonly archived: boolean;
    } | null;
};
export type ExtensionStateRecentProjectsReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: readonly string[];
};
export type ExtensionStateModelPreferencesReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly selectedModel: string;
        readonly favoriteModels: readonly string[];
        readonly enabledModels: readonly string[];
        readonly thinkingLevel: string;
    };
};
export type ExtensionActionSelectProjectResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.actions';
    readonly method: 'select-project';
    readonly previousProjectPath: string | null;
    readonly projectPath: string;
    readonly recentProjects: readonly string[];
};
export type ExtensionSessionResourceKind = 'change-request' | 'commit' | 'file' | 'image' | 'link' | 'site' | 'tool' | 'web-search';
export type ExtensionSessionResourceRole = 'output' | 'source';
export type ExtensionSessionResourceView = {
    readonly id: string;
    readonly title: string;
    readonly kind: ExtensionSessionResourceKind;
    readonly mimeType: string | null;
    readonly available: boolean;
    readonly isSource: boolean;
    readonly isOutput: boolean;
};
export type ExtensionSessionResourcePublishPayload = {
    readonly key: string;
    readonly title: string;
    readonly kind: 'image' | 'link';
    readonly role: ExtensionSessionResourceRole;
    readonly locator: string;
};
export type ExtensionSessionResourcesListPayload = {
    readonly cursor?: string | null;
    readonly limit?: number;
};
export type ExtensionSessionResourcesListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'list-resources';
    readonly resources: readonly ExtensionSessionResourceView[];
    readonly total: number;
    readonly nextCursor: string | null;
};
export type ExtensionSessionResourcePublishResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'publish-resource';
    readonly resource: ExtensionSessionResourceView;
};
export type ExtensionSettingsView = {
    readonly modelPreferences: ExtensionModelPrefs;
    readonly projectDisplayNames: Readonly<Record<string, string>>;
};
export type ExtensionModelPreferencesSettingsPatch = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
};
export type ExtensionSettingsUpdatePayload = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
    readonly projectDisplayNames?: Readonly<Record<string, string>>;
};
export type ExtensionSettingsGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsUpdateResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsSelectedValue = {
    readonly key: 'model-preferences';
    readonly value: ExtensionModelPrefs;
} | {
    readonly key: 'project-display-name';
    readonly projectPath: string;
    readonly value: string | null;
};
export type ExtensionSettingsGetSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
export type ExtensionSettingsUpdateSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
```

### Declarations from `dist/generated/storage.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** Which package store a call uses: package state or package configuration. */
export type ExtensionStorageKind = 'config' | 'state';
/** Which storage scope a call reads or writes. */
export type ExtensionStorageScopeSelector = 'global' | 'project';
/** The storage scope a result belongs to. */
export type ExtensionStorageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type ExtensionStorageGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'get';
    readonly key: string;
    readonly value: JsonValue;
};
export type ExtensionStorageSetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'set';
    readonly key: string;
    readonly value: JsonValue;
    readonly createdAt: number;
    readonly updatedAt: number;
};
export type ExtensionStorageDeleteResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'delete';
    readonly key: string;
    readonly deleted: true;
};
export type ExtensionStorageListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'list';
    readonly keys: readonly string[];
};
export type ExtensionRuntimeRegisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'register-contribution';
    readonly registeredContributionId: string;
};
export type ExtensionRuntimeUnregisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'unregister-contribution';
    readonly unregisteredContributionId: string;
    readonly unregistered: boolean;
};
```

### Declarations from `dist/main-runtime.d.ts`

```ts
import type { ExtensionMainBrokerSdk } from './sdk-types.js';
/** Whether the extension package was installed globally or for a single project. */
export type ExtensionMainPackageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
/** Identity metadata passed to a `trusted.main` extension's `activate(context)` entrypoint. */
export interface ExtensionMainIdentity {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly packagePath: string;
    readonly scope: ExtensionMainPackageScope;
    readonly contentHash: string;
}
/** Context passed by OpenWaggle to a `trusted.main` extension module's `activate(context)`. */
export interface ExtensionMainRuntimeContext {
    readonly extension: ExtensionMainIdentity;
    readonly sdk: ExtensionMainBrokerSdk;
}
/** Cleanup callback returned by `activate(context)`, run when the extension stops or reloads. */
export type ExtensionMainCleanup = () => void | Promise<void>;
export type ExtensionMainActivateResult = undefined | ExtensionMainCleanup;
/** Entrypoint exported by a `trusted.main` extension module (`export function activate(...)`). */
export type ExtensionMainActivate = (context: ExtensionMainRuntimeContext) => ExtensionMainActivateResult | Promise<ExtensionMainActivateResult>;
/** Module shape loaded from `manifest.trusted.main`. */
export interface ExtensionMainModule {
    readonly activate: ExtensionMainActivate;
}
```

### Declarations from `dist/openwaggle-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionInvokeScope, ExtensionStateSelector } from './core-types.js';
export type { ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, } from './generated/docs.js';
export type * from './generated/openwaggle.js';
/** The result of reading one state selector; each `ExtensionState*ReadResult` narrows it. */
export interface ExtensionSelectedStateReadResult<TValue> {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STATE;
    readonly method: typeof OPENWAGGLE_EXTENSION_BROKER.METHOD.READ_STATE;
    readonly scope: ExtensionInvokeScope;
    readonly selector: ExtensionStateSelector;
    readonly value: TValue;
}
```

### Declarations from `dist/registry-types.d.ts`

```ts
import type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement } from './contribution-types.js';
import type { ExtensionSessionSummaryDisclosure, ExtensionSessionSummaryRow, ExtensionSessionSummaryState } from './generated/manifest.js';
export type ExtensionPackageScopeKind = 'global' | 'project';
export interface ExtensionPackageScopeView {
    readonly kind: ExtensionPackageScopeKind;
    readonly label: string;
    readonly projectPath?: string;
}
export interface ExtensionContributionRegistryEntry {
    readonly extensionId: string;
    readonly extensionName: string;
    readonly extensionVersion: string;
    readonly scope: ExtensionPackageScopeView;
    readonly packagePath: string;
    readonly manifestPath: string;
    readonly contentHash: string;
    readonly projectPaths: readonly string[];
    readonly sessionId?: string;
    readonly appliesToAllRequestedProjects: boolean;
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
    readonly title: string;
    readonly label: string;
    readonly category?: string;
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly declaredScopes?: readonly ExtensionCapabilityScope[];
    readonly networkOrigins?: readonly string[];
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly runtime?: ExtensionContributionRuntime;
    readonly execution?: ExtensionExecutionPlacement;
    readonly entryPath?: string;
    readonly sessionSummary?: {
        readonly placement: 'context' | 'coordination' | 'details';
        readonly disclosure?: ExtensionSessionSummaryDisclosure;
        readonly state?: ExtensionSessionSummaryState;
        readonly rows: readonly ExtensionSessionSummaryRow[];
    };
}
```

### Declarations from `dist/runtime-types.d.ts`

```ts
export type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, } from './generated/storage.js';
```

### Declarations from `dist/storage-types.d.ts`

```ts
import type { ExtensionStorageGetResult } from './generated/storage.js';
export type { ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageKind, ExtensionStorageListResult, ExtensionStorageScope, ExtensionStorageScopeSelector, ExtensionStorageSetResult, } from './generated/storage.js';
/** The fields every storage result carries. */
export type ExtensionStorageResultBase = Pick<ExtensionStorageGetResult, 'extensionId' | 'contributionId' | 'capability' | 'storageKind' | 'storageScope'>;
```

### Declarations from `dist/validation-types.d.ts`

```ts
/**
 * One reason a value failed validation. `path` is the dotted field path the host reports in its
 * diagnostics, such as `contributions.sidePanels.0.icon`, with array items by index, and
 * `(root)` for the value itself. It is empty when reading the value threw, for example from a
 * throwing getter or a Proxy.
 */
export interface ExtensionValidationIssue {
    readonly path: string;
    readonly message: string;
}
/**
 * What a `validate*` helper returns: the valid value, or every issue it found. A valid value may
 * carry `warnings`, for parts OpenWaggle ignores without failing it, such as a manifest's
 * `openUrlSchemes` entry that is not on OpenWaggle's allow list.
 */
export type ExtensionValidationResult<TValue> = {
    readonly success: true;
    readonly value: TValue;
    readonly warnings?: readonly ExtensionValidationIssue[];
} | {
    readonly success: false;
    readonly issues: readonly ExtensionValidationIssue[];
};
```

### Declarations from `dist/syntax.d.ts`

```ts
export type OpenWaggleExtensionSyntaxPriority = 'visible' | 'near-viewport' | 'background';
export interface OpenWaggleExtensionSyntaxHighlightInput {
    readonly source: string;
    readonly language?: string;
    readonly path?: string;
    readonly priority?: OpenWaggleExtensionSyntaxPriority;
}
export interface OpenWaggleExtensionSyntaxToken {
    readonly content: string;
    readonly color?: string;
    readonly backgroundColor?: string;
    readonly fontStyle?: number;
}
export interface OpenWaggleExtensionSyntaxHighlightResult {
    readonly status: 'highlighted' | 'plain-text';
    readonly language: string;
    readonly foreground?: string;
    readonly background?: string;
    readonly lines: readonly (readonly OpenWaggleExtensionSyntaxToken[])[];
    readonly diagnostic?: string;
}
export interface OpenWaggleExtensionSyntaxHighlightOptions {
    readonly signal?: AbortSignal;
}
export interface OpenWaggleExtensionSyntaxSdk {
    readonly highlight: (input: OpenWaggleExtensionSyntaxHighlightInput, options?: OpenWaggleExtensionSyntaxHighlightOptions) => Promise<OpenWaggleExtensionSyntaxHighlightResult>;
}
export declare function createPlainExtensionSyntaxResult(input: {
    readonly source: string;
    readonly language?: string;
    readonly diagnostic?: string;
}): OpenWaggleExtensionSyntaxHighlightResult;
```

### Declarations from `dist/theme.d.ts`

```ts
import type { CreateOpenWaggleExtensionThemeOptions, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry } from './theme-types.js';
export { OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES } from './theme-data.js';
export type { CreateOpenWaggleExtensionThemeOptions, ExtensionThemeCssVariableResolver, OpenWaggleExtensionColorScheme, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry, OpenWaggleExtensionThemeCssVariables, OpenWaggleExtensionThemeTokens, OpenWaggleExtensionTypeScaleEntry, } from './theme-types.js';
export declare function createOpenWaggleExtensionTheme(options?: CreateOpenWaggleExtensionThemeOptions): OpenWaggleExtensionTheme;
export declare function extensionThemeCssVariableEntries(theme: OpenWaggleExtensionTheme): readonly OpenWaggleExtensionThemeCssVariableEntry[];
```

### Declarations from `dist/theme-types.d.ts`

```ts
export type OpenWaggleExtensionColorScheme = 'dark' | 'light' | 'high-contrast-dark' | 'high-contrast-light';
export interface OpenWaggleExtensionTypeScaleEntry {
    readonly fontSize: string;
    readonly lineHeight: string;
}
export interface OpenWaggleExtensionThemeTokens {
    readonly color: {
        readonly background: string;
        readonly surface: string;
        readonly surfaceRaised: string;
        readonly surfaceHover: string;
        readonly surfaceActive: string;
        readonly border: string;
        readonly borderStrong: string;
        readonly text: string;
        readonly textSubtle: string;
        readonly textMuted: string;
        readonly textDim: string;
        readonly accent: string;
        readonly accentDim: string;
        readonly success: string;
        readonly danger: string;
        readonly dangerText: string;
        readonly warning: string;
        readonly info: string;
        readonly infoText: string;
        readonly review: string;
        readonly plan: string;
        readonly progress: string;
        readonly neutral: string;
    };
    readonly typography: {
        readonly sansFamily: string;
        readonly monoFamily: string;
        readonly typeScale: {
            readonly xs: OpenWaggleExtensionTypeScaleEntry;
            readonly sm: OpenWaggleExtensionTypeScaleEntry;
            readonly base: OpenWaggleExtensionTypeScaleEntry;
            readonly lg: OpenWaggleExtensionTypeScaleEntry;
            readonly xl: OpenWaggleExtensionTypeScaleEntry;
            readonly twoXl: OpenWaggleExtensionTypeScaleEntry;
        };
    };
    readonly spacing: {
        readonly unit: string;
    };
    readonly radius: {
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
        readonly threeXl: string;
        readonly fourXl: string;
    };
    readonly shadow: {
        readonly twoXs: string;
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
    };
    readonly focus: {
        readonly ring: string;
        readonly shadow: string;
    };
}
export type OpenWaggleExtensionThemeCssVariables = OpenWaggleExtensionThemeTokens;
export interface OpenWaggleExtensionTheme {
    readonly colorScheme: OpenWaggleExtensionColorScheme;
    readonly tokens: OpenWaggleExtensionThemeTokens;
    readonly cssVariables: OpenWaggleExtensionThemeCssVariables;
}
export interface OpenWaggleExtensionThemeCssVariableEntry {
    readonly name: string;
    readonly value: string;
}
export type ExtensionThemeCssVariableResolver = (cssVariable: string, fallback: string) => string;
export interface CreateOpenWaggleExtensionThemeOptions {
    readonly colorScheme?: OpenWaggleExtensionColorScheme;
    readonly resolveCssVariable?: ExtensionThemeCssVariableResolver;
}
```

### Declarations from `dist/theme-data.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--ow-color-background';
        readonly surface: '--ow-color-surface';
        readonly surfaceRaised: '--ow-color-surface-raised';
        readonly surfaceHover: '--ow-color-surface-hover';
        readonly surfaceActive: '--ow-color-surface-active';
        readonly border: '--ow-color-border';
        readonly borderStrong: '--ow-color-border-strong';
        readonly text: '--ow-color-text';
        readonly textSubtle: '--ow-color-text-subtle';
        readonly textMuted: '--ow-color-text-muted';
        readonly textDim: '--ow-color-text-dim';
        readonly accent: '--ow-color-accent';
        readonly accentDim: '--ow-color-accent-dim';
        readonly success: '--ow-color-success';
        readonly danger: '--ow-color-danger';
        readonly dangerText: '--ow-color-danger-text';
        readonly warning: '--ow-color-warning';
        readonly info: '--ow-color-info';
        readonly infoText: '--ow-color-info-text';
        readonly review: '--ow-color-review';
        readonly plan: '--ow-color-plan';
        readonly progress: '--ow-color-progress';
        readonly neutral: '--ow-color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--ow-font-family-sans';
        readonly monoFamily: '--ow-font-family-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--ow-text-xs';
                readonly lineHeight: '--ow-text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--ow-text-sm';
                readonly lineHeight: '--ow-text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--ow-text-base';
                readonly lineHeight: '--ow-text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--ow-text-lg';
                readonly lineHeight: '--ow-text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--ow-text-xl';
                readonly lineHeight: '--ow-text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--ow-text-2xl';
                readonly lineHeight: '--ow-text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--ow-spacing';
    };
    readonly radius: {
        readonly xs: '--ow-radius-xs';
        readonly sm: '--ow-radius-sm';
        readonly md: '--ow-radius-md';
        readonly lg: '--ow-radius-lg';
        readonly xl: '--ow-radius-xl';
        readonly twoXl: '--ow-radius-2xl';
        readonly threeXl: '--ow-radius-3xl';
        readonly fourXl: '--ow-radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--ow-shadow-2xs';
        readonly xs: '--ow-shadow-xs';
        readonly sm: '--ow-shadow-sm';
        readonly md: '--ow-shadow-md';
        readonly lg: '--ow-shadow-lg';
        readonly xl: '--ow-shadow-xl';
        readonly twoXl: '--ow-shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--ow-focus-ring';
        readonly shadow: '--ow-focus-shadow';
    };
};
export declare const DEFAULT_EXTENSION_THEME_TOKENS: {
    readonly color: {
        readonly background: '#141719';
        readonly surface: '#1a1d22';
        readonly surfaceRaised: '#20242b';
        readonly surfaceHover: '#262b33';
        readonly surfaceActive: '#2b313a';
        readonly border: '#1e2229';
        readonly borderStrong: '#2a3240';
        readonly text: '#e7e9ee';
        readonly textSubtle: '#c9cdd6';
        readonly textMuted: '#9098a8';
        readonly textDim: '#8f98a8';
        readonly accent: '#f5a623';
        readonly accentDim: '#d18a2c';
        readonly success: '#4caf72';
        readonly danger: '#ef4444';
        readonly dangerText: '#f87171';
        readonly warning: '#f97316';
        readonly info: '#3b82f6';
        readonly infoText: '#60a5fa';
        readonly review: '#a78bfa';
        readonly plan: '#e879f9';
        readonly progress: '#7dd3fc';
        readonly neutral: '#9098a8';
    };
    readonly typography: {
        readonly sansFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
        readonly monoFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '0.75rem';
                readonly lineHeight: 'calc(1 / 0.75)';
            };
            readonly sm: {
                readonly fontSize: '0.875rem';
                readonly lineHeight: 'calc(1.25 / 0.875)';
            };
            readonly base: {
                readonly fontSize: '1rem';
                readonly lineHeight: 'calc(1.5 / 1)';
            };
            readonly lg: {
                readonly fontSize: '1.125rem';
                readonly lineHeight: 'calc(1.75 / 1.125)';
            };
            readonly xl: {
                readonly fontSize: '1.25rem';
                readonly lineHeight: 'calc(1.75 / 1.25)';
            };
            readonly twoXl: {
                readonly fontSize: '1.5rem';
                readonly lineHeight: 'calc(2 / 1.5)';
            };
        };
    };
    readonly spacing: {
        readonly unit: '0.25rem';
    };
    readonly radius: {
        readonly xs: '0.125rem';
        readonly sm: '0.25rem';
        readonly md: '0.375rem';
        readonly lg: '0.5rem';
        readonly xl: '0.75rem';
        readonly twoXl: '1rem';
        readonly threeXl: '1.5rem';
        readonly fourXl: '2rem';
    };
    readonly shadow: {
        readonly twoXs: '0 1px rgb(0 0 0 / 0.05)';
        readonly xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)';
        readonly sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)';
        readonly md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)';
        readonly lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)';
        readonly xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)';
        readonly twoXl: '0 25px 50px -12px rgb(0 0 0 / 0.25)';
    };
    readonly focus: {
        readonly ring: 'transparent';
        readonly shadow: 'none';
    };
};
export declare const SOURCE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--color-bg';
        readonly surface: '--color-bg-secondary';
        readonly surfaceRaised: '--color-bg-tertiary';
        readonly surfaceHover: '--color-bg-hover';
        readonly surfaceActive: '--color-bg-active';
        readonly border: '--color-border';
        readonly borderStrong: '--color-border-light';
        readonly text: '--color-text-primary';
        readonly textSubtle: '--color-text-secondary';
        readonly textMuted: '--color-text-tertiary';
        readonly textDim: '--color-text-muted';
        readonly accent: '--color-accent';
        readonly accentDim: '--color-accent-dim';
        readonly success: '--color-success';
        readonly danger: '--color-error';
        readonly dangerText: '--color-error-text';
        readonly warning: '--color-warning';
        readonly info: '--color-info';
        readonly infoText: '--color-info-text';
        readonly review: '--color-review';
        readonly plan: '--color-plan';
        readonly progress: '--color-progress';
        readonly neutral: '--color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--font-sans';
        readonly monoFamily: '--font-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--text-xs';
                readonly lineHeight: '--text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--text-sm';
                readonly lineHeight: '--text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--text-base';
                readonly lineHeight: '--text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--text-lg';
                readonly lineHeight: '--text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--text-xl';
                readonly lineHeight: '--text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--text-2xl';
                readonly lineHeight: '--text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--spacing';
    };
    readonly radius: {
        readonly xs: '--radius-xs';
        readonly sm: '--radius-sm';
        readonly md: '--radius-md';
        readonly lg: '--radius-lg';
        readonly xl: '--radius-xl';
        readonly twoXl: '--radius-2xl';
        readonly threeXl: '--radius-3xl';
        readonly fourXl: '--radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--shadow-2xs';
        readonly xs: '--shadow-xs';
        readonly sm: '--shadow-sm';
        readonly md: '--shadow-md';
        readonly lg: '--shadow-lg';
        readonly xl: '--shadow-xl';
        readonly twoXl: '--shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--focus-ring';
        readonly shadow: '--focus-shadow';
    };
};
export declare const EXTENSION_THEME_COLOR_KEYS: readonly ['background', 'surface', 'surfaceRaised', 'surfaceHover', 'surfaceActive', 'border', 'borderStrong', 'text', 'textSubtle', 'textMuted', 'textDim', 'accent', 'accentDim', 'success', 'danger', 'dangerText', 'warning', 'info', 'infoText', 'review', 'plan', 'progress', 'neutral'];
export declare const EXTENSION_THEME_TYPE_SCALE_KEYS: readonly ['xs', 'sm', 'base', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_TYPE_SCALE_ENTRY_KEYS: readonly ['fontSize', 'lineHeight'];
export declare const EXTENSION_THEME_SPACING_KEYS: readonly ['unit'];
export declare const EXTENSION_THEME_RADIUS_KEYS: readonly ['xs', 'sm', 'md', 'lg', 'xl', 'twoXl', 'threeXl', 'fourXl'];
export declare const EXTENSION_THEME_SHADOW_KEYS: readonly ['twoXs', 'xs', 'sm', 'md', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_FOCUS_KEYS: readonly ['ring', 'shadow'];
```

### Declarations from `dist/ui.d.ts`

```ts
export type { OpenWaggleExtensionUiButtonVariant, OpenWaggleExtensionUiTone, } from './ui-constants.js';
export { OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, } from './ui-constants.js';
export type OpenWaggleExtensionClassNamePart = string | false | null | undefined;
export declare function openWaggleExtensionClassName(...parts: readonly OpenWaggleExtensionClassNamePart[]): string;
export type { CreateOpenWaggleExtensionUiStylesheetOptions } from './ui-stylesheet.js';
export { createOpenWaggleExtensionUiStylesheet, extensionThemeCssVariableDeclarations, } from './ui-stylesheet.js';
```

### Declarations from `dist/ui-constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_UI_CLASS_NAMES: {
    readonly root: 'ow-extension-root';
    readonly panel: 'ow-extension-panel';
    readonly stack: 'ow-extension-stack';
    readonly row: 'ow-extension-row';
    readonly heading: 'ow-extension-heading';
    readonly text: 'ow-extension-text';
    readonly muted: 'ow-extension-muted';
    readonly divider: 'ow-extension-divider';
    readonly button: 'ow-extension-button';
    readonly input: 'ow-extension-input';
    readonly textarea: 'ow-extension-textarea';
    readonly select: 'ow-extension-select';
    readonly checkbox: 'ow-extension-checkbox';
    readonly badge: 'ow-extension-badge';
    readonly field: 'ow-extension-field';
    readonly alert: 'ow-extension-alert';
    readonly syntaxBlock: 'ow-syntax-block';
    readonly syntaxLineNumber: 'ow-syntax-line-number';
};
export declare const OPENWAGGLE_EXTENSION_UI_ATTRIBUTES: {
    readonly tone: 'data-ow-tone';
    readonly variant: 'data-ow-variant';
};
export type OpenWaggleExtensionUiTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
export type OpenWaggleExtensionUiButtonVariant = 'primary' | 'secondary' | 'ghost';
```

### Declarations from `dist/ui-stylesheet.d.ts`

```ts
import type { OpenWaggleExtensionTheme } from './theme-types.js';
export interface CreateOpenWaggleExtensionUiStylesheetOptions {
    readonly theme?: OpenWaggleExtensionTheme;
    readonly scopeSelector?: string;
    readonly includeThemeVariables?: boolean;
}
export declare function extensionThemeCssVariableDeclarations(theme?: OpenWaggleExtensionTheme): string;
export declare function createOpenWaggleExtensionUiStylesheet(options?: CreateOpenWaggleExtensionUiStylesheetOptions): string;
```

### Declarations from `dist/docs.d.ts`

```ts
export type * from './generated/docs.js';
```

### Declarations from `dist/manifest.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION } from './constants.js';
import type { OpenWaggleExtensionManifest } from './generated/manifest.js';
export type * from './generated/manifest.js';
export type OpenWaggleExtensionManifestFile = typeof OPENWAGGLE_EXTENSION.MANIFEST_FILE;
/**
 * Returns the manifest unchanged, typed as precisely as it was written. It checks the shape at
 * compile time only; `validateExtensionManifest` from `@openwaggle/extension-sdk/validation`
 * checks a manifest at run time.
 */
export declare function defineExtensionManifest<const TManifest extends OpenWaggleExtensionManifest>(manifest: TManifest): TManifest;
```

### Declarations from `dist/memory-refusal.d.ts`

```ts
/**
 * Throw this from `save`, `delete` or `setLoad` when the provider understands the request and will
 * not do it, such as a note the user changed a moment ago. OpenWaggle shows `reason` to the user
 * and to the agent, after the provider's name.
 *
 * Any other error a provider throws, and this one from any other method, is shown as a general
 * message, with its own message only in OpenWaggle's log.
 *
 * Write `reason` as one or two plain sentences that say what is wrong and what to do about it.
 * OpenWaggle shows at most 300 characters on one line, as plain text. Leave out full file paths,
 * internals and secrets, because the reason is also sent to the model.
 */
export declare class MemoryProviderRefusedError extends Error {
    readonly code = "openwaggle-memory-refused";
    readonly reason: string;
    constructor(reason: string, options?: ErrorOptions);
}
```

## Export `./agent-loop`

Types: `dist/agent-loop.d.ts`

### Declarations from `dist/agent-loop.d.ts`

```ts
export type * from './generated/agent-loop.js';
```

### Declarations from `dist/generated/agent-loop.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** A tool call, and its result once it has one, for a tool renderer. */
export type OpenWaggleToolCallSurfaceInput = {
    readonly surface: 'tool';
    readonly toolCall: {
        readonly id: string;
        readonly name: string;
        readonly input?: JsonValue;
    };
    readonly toolResult?: {
        readonly ok: boolean;
        readonly output?: JsonValue;
        readonly error?: string;
    };
};
/** A custom message for a custom message renderer. */
export type OpenWaggleCustomMessageSurfaceInput = {
    readonly surface: 'custom-message';
    readonly message: {
        readonly name: string;
        readonly payload?: JsonValue;
    };
};
/** An interaction request for an interaction renderer. */
export type OpenWaggleInteractionSurfaceInput = {
    readonly surface: 'interaction';
    readonly interaction: {
        readonly id: string;
        readonly customType: string;
        readonly payload?: JsonValue;
    };
};
/** The transcript a transcript renderer draws. */
export type OpenWaggleTranscriptSurfaceInput = {
    readonly surface: 'transcript';
    readonly transcript: {
        readonly sessionId?: string;
        readonly messageCount: number;
        readonly payload?: JsonValue;
    };
};
/** The status a status widget shows. */
export type OpenWaggleStatusSurfaceInput = {
    readonly surface: 'status';
    readonly status: {
        readonly label: string;
        readonly payload?: JsonValue;
    };
};
/** What the host passes a renderer surface, by surface. */
export type OpenWaggleAgentLoopSurfaceInput = OpenWaggleCustomMessageSurfaceInput | OpenWaggleInteractionSurfaceInput | OpenWaggleStatusSurfaceInput | OpenWaggleToolCallSurfaceInput | OpenWaggleTranscriptSurfaceInput;
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

## Export `./constants`

Types: `dist/constants.d.ts`

### Declarations from `dist/constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_BROKER: {
    readonly CAPABILITY: {
        readonly HOST_CONTEXT: 'openwaggle.host.context';
        readonly STORAGE: 'openwaggle.storage';
        readonly STATE: 'openwaggle.state';
        readonly ACTIONS: 'openwaggle.actions';
        readonly SETTINGS: 'openwaggle.settings';
        readonly DOCS: 'openwaggle.docs';
        readonly RUNTIME: 'openwaggle.runtime';
        readonly RESOURCES: 'openwaggle.resources';
        readonly SQLITE: 'openwaggle.sqlite';
        readonly EMBEDDINGS: 'openwaggle.embeddings';
        /** `notifyChanged` from a frame; authorized by `contributions.memoryProviders`, not `capabilities`. */
        readonly MEMORY: 'openwaggle.memory';
    };
    readonly CAPABILITIES: readonly ("openwaggle.actions" | "openwaggle.docs" | "openwaggle.embeddings" | "openwaggle.host.context" | "openwaggle.memory" | "openwaggle.resources" | "openwaggle.runtime" | "openwaggle.settings" | "openwaggle.sqlite" | "openwaggle.state" | "openwaggle.storage")[];
    readonly CAPABILITY_METHODS: readonly [{
        readonly capability: "openwaggle.host.context";
        readonly methods: readonly ["get-scope"];
    }, {
        readonly capability: "openwaggle.storage";
        readonly methods: readonly ["get", "set", "delete", "list"];
    }, {
        readonly capability: "openwaggle.state";
        readonly methods: readonly ["get-state", "read-state"];
    }, {
        readonly capability: "openwaggle.actions";
        readonly methods: readonly ["select-project"];
    }, {
        readonly capability: "openwaggle.settings";
        readonly methods: readonly ["get-settings", "update-settings", "get-setting", "update-setting"];
    }, {
        readonly capability: "openwaggle.docs";
        readonly methods: readonly ["discover-docs", "resolve-docs-topic"];
    }, {
        readonly capability: "openwaggle.runtime";
        readonly methods: readonly ["register-contribution", "unregister-contribution"];
    }, {
        readonly capability: "openwaggle.resources";
        readonly methods: readonly ["list-resources", "publish-resource"];
    }, {
        readonly capability: "openwaggle.sqlite";
        readonly methods: readonly ["open", "query", "get", "run", "transaction", "migrate", "close"];
    }, {
        readonly capability: "openwaggle.embeddings";
        readonly methods: readonly ["info", "embed"];
    }];
    readonly METHOD: {
        readonly GET_SCOPE: 'get-scope';
        readonly GET: 'get';
        readonly SET: 'set';
        readonly DELETE: 'delete';
        readonly LIST: 'list';
        readonly GET_STATE: 'get-state';
        readonly READ_STATE: 'read-state';
        readonly SELECT_PROJECT: 'select-project';
        readonly GET_SETTINGS: 'get-settings';
        readonly UPDATE_SETTINGS: 'update-settings';
        readonly GET_SETTING: 'get-setting';
        readonly UPDATE_SETTING: 'update-setting';
        readonly DISCOVER_DOCS: 'discover-docs';
        readonly RESOLVE_DOCS_TOPIC: 'resolve-docs-topic';
        readonly REGISTER_CONTRIBUTION: 'register-contribution';
        readonly UNREGISTER_CONTRIBUTION: 'unregister-contribution';
        readonly LIST_RESOURCES: 'list-resources';
        readonly PUBLISH_RESOURCE: 'publish-resource';
        readonly OPEN: 'open';
        readonly QUERY: 'query';
        readonly RUN: 'run';
        readonly TRANSACTION: 'transaction';
        readonly MIGRATE: 'migrate';
        readonly CLOSE: 'close';
        readonly INFO: 'info';
        readonly EMBED: 'embed';
        readonly NOTIFY_CHANGED: 'notify-changed';
    };
    readonly METHODS: readonly ("close" | "delete" | "discover-docs" | "embed" | "get" | "get-scope" | "get-setting" | "get-settings" | "get-state" | "info" | "list" | "list-resources" | "migrate" | "notify-changed" | "open" | "publish-resource" | "query" | "read-state" | "register-contribution" | "resolve-docs-topic" | "run" | "select-project" | "set" | "transaction" | "unregister-contribution" | "update-setting" | "update-settings")[];
    readonly FAILURE_CODE: {
        readonly INVALID_INPUT: 'invalid-input';
        readonly INVALID_PAYLOAD: 'invalid-payload';
        readonly UNKNOWN_EXTENSION: 'unknown-extension';
        readonly DISABLED_EXTENSION: 'disabled-extension';
        readonly UNKNOWN_CONTRIBUTION: 'unknown-contribution';
        readonly UNDECLARED_CAPABILITY: 'undeclared-capability';
        readonly UNDECLARED_METHOD: 'undeclared-method';
        readonly UNDECLARED_SCOPE: 'undeclared-scope';
        readonly OUT_OF_SCOPE: 'out-of-scope';
        readonly UNSUPPORTED_CAPABILITY: 'unsupported-capability';
        readonly UNSUPPORTED_METHOD: 'unsupported-method';
        readonly HOST_ERROR: 'host-error';
        readonly TRANSPORT_FAILED: 'transport-failed';
    };
    readonly FAILURE_CODES: readonly ("disabled-extension" | "host-error" | "invalid-input" | "invalid-payload" | "out-of-scope" | "transport-failed" | "undeclared-capability" | "undeclared-method" | "undeclared-scope" | "unknown-contribution" | "unknown-extension" | "unsupported-capability" | "unsupported-method")[];
    readonly OUTCOME: {
        readonly SUCCEEDED: 'succeeded';
        readonly REJECTED: 'rejected';
    };
    readonly OUTCOMES: readonly ("rejected" | "succeeded")[];
    readonly STATE_SELECTOR: {
        readonly CURRENT_PROJECT: 'current-project';
        readonly CURRENT_SESSION: 'current-session';
        readonly CURRENT_BRANCH: 'current-branch';
        readonly RECENT_PROJECTS: 'recent-projects';
        readonly MODEL_PREFERENCES: 'model-preferences';
    };
    readonly STATE_SELECTORS: readonly ("current-branch" | "current-project" | "current-session" | "model-preferences" | "recent-projects")[];
    readonly SETTING_KEY: {
        readonly MODEL_PREFERENCES: 'model-preferences';
        readonly PROJECT_DISPLAY_NAME: 'project-display-name';
    };
    readonly SETTING_KEYS: readonly ("model-preferences" | "project-display-name")[];
};
export declare const OPENWAGGLE_EXTENSION: {
    readonly MANIFEST_FILE: 'openwaggle.extension.json';
    readonly SDK_VERSION: '0.1.0';
    readonly PROJECT_ROOT_SEGMENTS: readonly ['.openwaggle', 'extensions'];
    readonly GLOBAL_EXTENSIONS_DIR: 'extensions';
    readonly SCOPE: {
        readonly GLOBAL_KIND: 'global';
        readonly PROJECT_KIND: 'project';
        readonly GLOBAL_ID: 'global';
    };
    readonly LIMITS: {
        readonly ID_MAX_LENGTH: 96;
        readonly CONTRIBUTION_ID_MAX_LENGTH: 128;
        readonly NAME_MAX_LENGTH: 120;
        readonly DESCRIPTION_MAX_LENGTH: 2000;
        readonly RELATIVE_PATH_MAX_LENGTH: 260;
        readonly NETWORK_ORIGIN_MAX_LENGTH: 300;
        readonly RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH: 120;
        readonly BUILD_COMMAND_MAX_LENGTH: 500;
        readonly BUILD_LOG_MAX_LENGTH: 4000;
        readonly BUILD_COMMAND_TIMEOUT_MS: number;
    };
    readonly PATTERNS: {
        readonly WINDOWS_ABSOLUTE_PATH: RegExp;
        readonly ID: RegExp;
        readonly CONTRIBUTION_ID: RegExp;
        readonly SEMVER_VERSION: RegExp;
    };
    readonly PATH: {
        readonly NUL_CHARACTER: '\0';
        readonly POSIX_SEPARATOR: '/';
        readonly WINDOWS_SEPARATOR: '\\';
        readonly RELATIVE_PARENT_SEGMENT: '..';
        readonly CURRENT_DIRECTORY_SEGMENT: '.';
    };
    readonly RUNTIME_MODULE_PROTOCOL: {
        readonly MODULE_CONTEXT_SEGMENT: '__context__';
    };
    readonly CAPABILITY_SCOPES: readonly ['app', 'project', 'session', 'branch'];
    readonly CONTRIBUTION_FAMILY: {
        readonly COMMANDS: 'commands';
        readonly SLASH_COMMANDS: 'slashCommands';
        readonly ROUTES: 'routes';
        readonly SETTINGS_SECTIONS: 'settingsSections';
        readonly SIDE_PANELS: 'sidePanels';
        readonly DIALOGS: 'dialogs';
        readonly TRANSCRIPT_RENDERERS: 'transcriptRenderers';
        readonly TOOL_RENDERERS: 'toolRenderers';
        readonly CUSTOM_MESSAGE_RENDERERS: 'customMessageRenderers';
        readonly INTERACTION_RENDERERS: 'interactionRenderers';
        readonly STATUS_WIDGETS: 'statusWidgets';
        readonly SESSION_SUMMARY_SECTIONS: 'sessionSummarySections';
    };
    readonly CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands", "routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets", "sessionSummarySections"];
    readonly COMMAND_CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands"];
    readonly CONTRIBUTION_RUNTIME: {
        readonly FEDERATED_MODULE: 'federated-module';
        readonly TRUSTED_RENDERER: 'trusted-renderer';
    };
    readonly CONTRIBUTION_RUNTIMES: readonly ("federated-module" | "trusted-renderer")[];
    readonly EXECUTION_PLACEMENT: {
        readonly HOST_RENDERER: 'host-renderer';
        readonly FRAME: 'frame';
    };
    readonly EXECUTION_PLACEMENTS: readonly ("frame" | "host-renderer")[];
    readonly STORAGE: {
        readonly KIND: {
            readonly STATE: 'state';
            readonly CONFIG: 'config';
        };
        readonly KINDS: readonly ("config" | "state")[];
        readonly SCOPE: {
            readonly GLOBAL_KIND: 'global';
            readonly PROJECT_KIND: 'project';
            readonly GLOBAL_ID: 'global';
        };
        readonly SCOPE_KINDS: readonly ("global" | "project")[];
        readonly KEY_MAX_LENGTH: 160;
    };
    readonly ENTRY_CONTRIBUTION_FAMILIES: readonly ["routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly SLOT_CONTRIBUTION_FAMILIES: readonly ["settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly INSTALL_SOURCE: {
        readonly PREBUILT: 'prebuilt';
        readonly LOCAL_BUILD: 'local-build';
    };
    readonly INSTALL_SOURCES: readonly ("local-build" | "prebuilt")[];
    readonly RUNTIME_REQUIREMENT_TYPE: {
        readonly BINARY: 'binary';
        readonly COMMAND: 'command';
    };
    readonly RUNTIME_REQUIREMENT_TYPES: readonly ("binary" | "command")[];
    readonly MEMORY_PROVIDER: {
        readonly STORAGE_KIND: {
            readonly LOCAL: 'local';
            readonly CLOUD: 'cloud';
        };
        readonly STORAGE_KINDS: readonly ("cloud" | "local")[];
        readonly SCOPE: {
            readonly PERSONAL: 'personal';
            readonly PROJECT: 'project';
        };
        readonly SCOPES: readonly ("personal" | "project")[];
    };
    readonly NETWORK_ACCESS_MODE: {
        readonly BROKERED: 'brokered';
        readonly RESTRICTED: 'restricted';
        readonly DIRECT: 'direct';
    };
    readonly NETWORK_ACCESS_MODES: readonly ("brokered" | "direct" | "restricted")[];
};
```

## Export `./context`

Types: `dist/context.d.ts`

### Declarations from `dist/context.d.ts`

```ts
import type { ExtensionBrokerSdk } from './sdk-types.js';
import type { JsonValue } from './json.js';
import { type OpenWaggleExtensionSyntaxSdk } from './syntax.js';
import { createOpenWaggleExtensionTheme, extensionThemeCssVariableEntries, type OpenWaggleExtensionTheme } from './theme.js';
import type { ExtensionContributionRegistryEntry } from './types.js';
import { createOpenWaggleExtensionUiStylesheet, OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, openWaggleExtensionClassName } from './ui.js';
export interface OpenWaggleExtensionSurfaceContext {
    readonly extension: {
        readonly id: string;
        readonly name: string;
        readonly version: string;
    };
    readonly contribution: {
        readonly id: string;
        readonly title: string;
        readonly family: string;
    };
    readonly surface: {
        readonly family: string;
        readonly execution: string;
        readonly payload?: JsonValue;
    };
    readonly packagePath: string;
    readonly projectPaths: readonly string[];
    /** Present when the host resolved this surface for a specific Session. */
    readonly sessionId?: string;
    readonly theme: OpenWaggleExtensionTheme;
}
export interface OpenWaggleExtensionSurfaceSdk {
    readonly sendAction: (actionId: string, payload?: JsonValue) => Promise<void>;
    readonly respondInteraction: (value: JsonValue | null) => Promise<void>;
    readonly syntax: OpenWaggleExtensionSyntaxSdk;
}
export type OpenWaggleExtensionSdk = ExtensionBrokerSdk & {
    readonly surface: OpenWaggleExtensionSurfaceSdk;
};
export interface OpenWaggleExtensionSharedModules {
    readonly sdk: {
        readonly openWaggleVersion: string;
    };
    readonly theme: {
        readonly current: OpenWaggleExtensionTheme;
        readonly createTheme: typeof createOpenWaggleExtensionTheme;
        readonly cssVariableEntries: typeof extensionThemeCssVariableEntries;
    };
    readonly ui: {
        readonly classNames: typeof OPENWAGGLE_EXTENSION_UI_CLASS_NAMES;
        readonly attributes: typeof OPENWAGGLE_EXTENSION_UI_ATTRIBUTES;
        readonly className: typeof openWaggleExtensionClassName;
        readonly createStylesheet: typeof createOpenWaggleExtensionUiStylesheet;
    };
}
export interface OpenWaggleExtensionMountContext extends OpenWaggleExtensionSurfaceContext {
    readonly root: HTMLElement;
    readonly sdk: OpenWaggleExtensionSdk;
    readonly modules: OpenWaggleExtensionSharedModules;
}
export type OpenWaggleExtensionMountCleanup = () => void;
export type OpenWaggleExtensionMountResult = undefined | OpenWaggleExtensionMountCleanup;
export interface OpenWaggleFederatedModule {
    readonly mount: (context: OpenWaggleExtensionMountContext) => OpenWaggleExtensionMountResult | Promise<OpenWaggleExtensionMountResult>;
}
export interface CreateOpenWaggleExtensionSurfaceContextInput {
    readonly entry: ExtensionContributionRegistryEntry;
    readonly surfacePayload?: JsonValue;
    readonly theme?: OpenWaggleExtensionTheme;
}
export declare function createNoopExtensionSurfaceSdk(): OpenWaggleExtensionSurfaceSdk;
export declare function createOpenWaggleExtensionSharedModules(theme?: OpenWaggleExtensionTheme): OpenWaggleExtensionSharedModules;
export declare function createOpenWaggleExtensionSurfaceContext(input: CreateOpenWaggleExtensionSurfaceContextInput): OpenWaggleExtensionSurfaceContext;
```

### Declarations from `dist/sdk-types.d.ts`

```ts
import type { ExtensionEmbeddingsSdk } from './embeddings.js';
import type { JsonValue } from './json.js';
import type { ExtensionMemoryNotifierSdk, ExtensionMemorySdk } from './memory.js';
import type { ExtensionSqliteSdk } from './sqlite.js';
import type { ExtensionActionSelectProjectResult, ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, ExtensionInvokeFailure, ExtensionInvokeInput, ExtensionInvokeResult, ExtensionInvokeScope, ExtensionInvokeSuccess, ExtensionModelPreferencesSettingsPatch, ExtensionRuntimeRegisterContributionPayload, ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionPayload, ExtensionRuntimeUnregisterContributionResult, ExtensionSessionResourcePublishPayload, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListPayload, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdatePayload, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './types.js';
export type ExtensionOperationSuccess<TValue> = ExtensionInvokeSuccess<TValue>;
export type ExtensionStorageGetOperationResult = ExtensionOperationSuccess<ExtensionStorageGetResult> | ExtensionInvokeFailure;
export type ExtensionStorageSetOperationResult = ExtensionOperationSuccess<ExtensionStorageSetResult> | ExtensionInvokeFailure;
export type ExtensionStorageDeleteOperationResult = ExtensionOperationSuccess<ExtensionStorageDeleteResult> | ExtensionInvokeFailure;
export type ExtensionStorageListOperationResult = ExtensionOperationSuccess<ExtensionStorageListResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeRegisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeRegisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeUnregisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeUnregisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionStateReadOperationResult = ExtensionOperationSuccess<ExtensionStateReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentProjectReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentProjectReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentSessionReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentSessionReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentBranchReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentBranchReadResult> | ExtensionInvokeFailure;
export type ExtensionStateRecentProjectsReadOperationResult = ExtensionOperationSuccess<ExtensionStateRecentProjectsReadResult> | ExtensionInvokeFailure;
export type ExtensionStateModelPreferencesReadOperationResult = ExtensionOperationSuccess<ExtensionStateModelPreferencesReadResult> | ExtensionInvokeFailure;
export type ExtensionSelectProjectOperationResult = ExtensionOperationSuccess<ExtensionActionSelectProjectResult> | ExtensionInvokeFailure;
export type ExtensionDocsDiscoverOperationResult = ExtensionOperationSuccess<ExtensionDocsDiscoverResult> | ExtensionInvokeFailure;
export type ExtensionDocsResolveTopicOperationResult = ExtensionOperationSuccess<ExtensionDocsResolveTopicResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetSettingResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateSettingResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcesListOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcesListResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcePublishOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcePublishResult> | ExtensionInvokeFailure;
export interface ExtensionSdkIdentity {
    readonly extensionId: string;
    readonly contributionId: string;
}
export interface ExtensionSdkInvokeRequest {
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
}
export type ExtensionBrokerTransport = (input: ExtensionInvokeInput) => Promise<ExtensionInvokeResult>;
export type ExtensionSdkInvoke = (request: ExtensionSdkInvokeRequest) => Promise<ExtensionInvokeResult>;
export interface ExtensionStorageScopeSdk {
    readonly get: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageGetResult>>;
    readonly set: (scope: ExtensionInvokeScope, key: string, value: JsonValue) => Promise<ExtensionInvokeResult<ExtensionStorageSetResult>>;
    readonly delete: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageDeleteResult>>;
    readonly list: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStorageListResult>>;
}
export interface ExtensionPackageStorageKindSdk {
    readonly global: ExtensionStorageScopeSdk;
    readonly project: ExtensionStorageScopeSdk;
}
export interface ExtensionPackageStorageSdk {
    readonly packageState: ExtensionPackageStorageKindSdk;
    readonly packageConfig: ExtensionPackageStorageKindSdk;
}
export interface ExtensionOpenWaggleStateSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateReadResult>>;
    readonly readCurrentProject: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentProjectReadResult>>;
    readonly readCurrentSession: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentSessionReadResult>>;
    readonly readCurrentBranch: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentBranchReadResult>>;
    readonly readRecentProjects: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateRecentProjectsReadResult>>;
    readonly readModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateModelPreferencesReadResult>>;
}
export interface ExtensionOpenWaggleSettingsSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetResult>>;
    readonly getModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly updateModelPreferences: (scope: ExtensionInvokeScope, value: ExtensionModelPreferencesSettingsPatch) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly getProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly setProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string, value: string | null) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly update: (scope: ExtensionInvokeScope, settings: ExtensionSettingsUpdatePayload) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateResult>>;
}
/** What the folder dialog of `openWaggle.actions.chooseFolder` shows. */
export interface ExtensionChooseFolderInput {
    /** The title, up to 200 characters, shown as `<Extension> (<id>): <title>`. */
    readonly title?: string;
    /** The folder the dialog opens in, up to 4,096 characters. */
    readonly defaultPath?: string;
}
/** The folder the person chose. */
export interface ExtensionChosenFolder {
    readonly path: string;
}
export interface ExtensionOpenWaggleSdk {
    readonly state: ExtensionOpenWaggleStateSdk;
    readonly actions: {
        readonly selectProject: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionActionSelectProjectResult>>;
        readonly openExternal: (url: string) => Promise<void>;
        /**
         * Opens the window's folder dialog, which can make a new folder. `null` on cancel, while another
         * folder dialog is open, for input it cannot read, and under automation (no dialog opens). A
         * frame only: a `trusted.main` module has no window and gets an error.
         */
        readonly chooseFolder: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
    };
    readonly settings: ExtensionOpenWaggleSettingsSdk;
    readonly docs: {
        readonly discover: (scope: ExtensionInvokeScope, input?: ExtensionDocsDiscoverPayload) => Promise<ExtensionInvokeResult<ExtensionDocsDiscoverResult>>;
        readonly resolveTopic: (scope: ExtensionInvokeScope, input: ExtensionDocsResolveTopicPayload) => Promise<ExtensionInvokeResult<ExtensionDocsResolveTopicResult>>;
    };
    readonly resources: ExtensionOpenWaggleResourcesSdk;
}
export type ExtensionSessionInvokeScope = Extract<ExtensionInvokeScope, {
    readonly kind: 'session';
}>;
export interface ExtensionOpenWaggleResourcesSdk {
    readonly list: (scope: ExtensionSessionInvokeScope, input?: ExtensionSessionResourcesListPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcesListResult>>;
    readonly publish: (scope: ExtensionSessionInvokeScope, resource: ExtensionSessionResourcePublishPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcePublishResult>>;
}
/** @deprecated Use {@link ExtensionOpenWaggleResourcesSdk}. */
export type ExtensionOpenWaggleSessionResourcesSdk = ExtensionOpenWaggleResourcesSdk;
export interface ExtensionRuntimeContributionSdk {
    readonly registerContribution: (scope: ExtensionInvokeScope, registration: ExtensionRuntimeRegisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeRegisterContributionResult>>;
    readonly unregisterContribution: (scope: ExtensionInvokeScope, unregistration: ExtensionRuntimeUnregisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeUnregisterContributionResult>>;
}
interface ExtensionBrokerSdkCapabilities {
    readonly invoke: ExtensionSdkInvoke;
    readonly hostContext: {
        readonly getScope: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult>;
    };
    readonly storage: ExtensionPackageStorageSdk;
    readonly openWaggle: ExtensionOpenWaggleSdk;
    readonly runtime: ExtensionRuntimeContributionSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.sqlite` capability (ADR 0097). Typed
     * optional because an extension can run on a Host older than the one it was built against, and
     * the capability is opt-in: check it before use, or declare `openwaggle.sqlite` in `capabilities`
     * and read the `ExtensionCapabilityError` an older Host answers with.
     */
    readonly sqlite?: ExtensionSqliteSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.embeddings` capability (ADR 0097). Typed
     * optional for the same reason as `sqlite`: an older Host does not have it.
     */
    readonly embeddings?: ExtensionEmbeddingsSdk;
}
/** The broker SDK a frame (`context.sdk` in a federated module) gets. */
export interface ExtensionBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /** `notifyChanged` only; registering a provider is for the `trusted.main` module (ADR 0097). */
    readonly memory: ExtensionMemoryNotifierSdk;
}
/** The broker SDK a `trusted.main` module gets (`context.sdk` in `activate`). */
export interface ExtensionMainBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /**
     * Present on hosts that support extension Memory providers (ADR 0097). Typed optional because an
     * extension can run on a Host older than the one it was built against, which has no Memory
     * providers; check it before `registerProvider`. A frame's `memory` is always there, since a
     * frame is served by the Host it runs against.
     */
    readonly memory?: ExtensionMemorySdk;
}
export interface CreateOpenWaggleSdkOptions {
    readonly openExternal?: (url: string) => Promise<void>;
    readonly chooseFolder?: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
}
export {};
```

### Declarations from `dist/embeddings.d.ts`

```ts
/**
 * Opt-in Host-managed local embeddings capability (`openwaggle.embeddings`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.embeddings` in `openwaggle.extension.json` and call
 * `context.sdk.embeddings?.info()` / `embed(...)` to share OpenWaggle's local embedding model
 * instead of bundling duplicate model weights.
 */
export type ExtensionEmbeddingsUnavailableState = 'missing' | 'downloading' | 'offline' | 'failed';
export interface ExtensionEmbeddingsUnavailable {
    readonly available: false;
    readonly state: ExtensionEmbeddingsUnavailableState;
    readonly message?: string;
}
export interface ExtensionEmbeddingsAvailableInfo {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
}
export type ExtensionEmbeddingsInfo = ExtensionEmbeddingsAvailableInfo | ExtensionEmbeddingsUnavailable;
export type ExtensionEmbeddingsPurpose = 'query' | 'passage';
export interface ExtensionEmbeddingsEmbedRequest {
    readonly texts: readonly string[];
    readonly purpose: ExtensionEmbeddingsPurpose;
}
export interface ExtensionEmbeddingsAvailableResult {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
}
export type ExtensionEmbeddingsEmbedResult = ExtensionEmbeddingsAvailableResult | ExtensionEmbeddingsUnavailable;
export interface ExtensionEmbeddingsSdk {
    /** Report whether the Host local embedding model is ready or why it is currently unavailable. */
    readonly info: () => Promise<ExtensionEmbeddingsInfo>;
    /** Embed one or more strings for retrieval (`'query'`) or indexing (`'passage'`). */
    readonly embed: (request: ExtensionEmbeddingsEmbedRequest) => Promise<ExtensionEmbeddingsEmbedResult>;
}
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

### Declarations from `dist/memory.d.ts`

```ts
/**
 * Memory provider contract for OpenWaggle extensions (ADR 0097).
 *
 * Extensions register Memory providers dynamically at run time from their `trusted.main` module
 * through `context.sdk.memory.registerProvider(...)`, and may also declare static metadata under
 * `contributions.memoryProviders` in `openwaggle.extension.json`. All operations use plain async
 * TypeScript functions with no Effect dependency.
 */
export type MemoryProviderStorageKind = 'local' | 'cloud';
export type MemoryProviderScopeKind = 'personal' | 'project';
export type MemoryProviderScope = {
    readonly kind: 'personal';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type MemoryNoteLoadKind = 'always' | 'on-demand';
export type MemoryNoteAuthor = 'agent' | 'user';
export type MemoryNoteExpiryFilter = 'current' | 'expired' | 'all';
/**
 * A Note returned by a Memory provider. Only `id` and `text` are required; OpenWaggle fills
 * sensible defaults for omitted fields (such as `load: 'on-demand'`).
 */
export interface MemoryProviderReadNote {
    /** Provider-owned non-empty string identifier for this note. */
    readonly id: string;
    /** One-line note text shown to the agent and in the Memory page. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or only on search. Defaults to `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note, when known. */
    readonly sourceSessionId?: string;
    /** External source label (for example an imported file or vault path). */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt?: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt?: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy?: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
    /** Marks an individual note as read-only even when served by a read-write provider. */
    readonly readOnly?: true;
    /** Optional provider folder or grouping label shown in the Memory page. */
    readonly folder?: string;
    /**
     * Optional link that opens the source note: an `https:` link opens in the user's browser. A link
     * with a scheme the manifest declares in `openUrlSchemes` (`obsidian://open?vault=…&file=…`)
     * opens in the app that handles it, once the user allows that scheme for this extension. Any
     * other scheme is dropped, and the note shows no link.
     */
    readonly openUrl?: string;
}
/** A Note passed by OpenWaggle when saving to a read-write Memory provider. */
export interface MemoryProviderWriteNote {
    /** Note ID chosen by OpenWaggle, or an existing provider ID when updating a note in place. */
    readonly id: string;
    /** One-line note text. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or is searched on demand. */
    readonly load: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note; omitted for notes written in Settings. */
    readonly sourceSessionId?: string;
    /** External source label preserved across imports or migrations. */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
}
export interface MemoryProviderListNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Filter by load kind; omitted lists both `'always'` and `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Filter by expiry; defaults to `'current'` (excludes expired notes). */
    readonly expiry?: MemoryNoteExpiryFilter;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderListNotesResult {
    readonly notes: readonly MemoryProviderReadNote[];
}
export interface MemoryProviderSearchNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Search words, already scrubbed of secrets by OpenWaggle. */
    readonly query: string;
    /** Maximum number of results to return. */
    readonly limit?: number;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSearchResult {
    readonly note: MemoryProviderReadNote;
    /** Provider-specific relevance score (higher is more relevant). */
    readonly score?: number;
    /** Optional matching excerpt or passage for long documents such as vault notes. */
    readonly passage?: string;
}
export interface MemoryProviderSearchNotesResult {
    readonly results: readonly MemoryProviderSearchResult[];
}
export interface MemoryProviderSaveNoteRequest {
    readonly scope: MemoryProviderScope;
    /** Added when its ID is new; full replace when the scope already holds a note with that ID. */
    readonly note: MemoryProviderWriteNote;
    /** Note IDs this save replaces or merges, removed in the same operation. */
    readonly replaces?: readonly string[];
    /** Previous scope when moving a note between scopes (for example Project to Personal). */
    readonly movedFrom?: MemoryProviderScope;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSaveNoteResult {
    readonly note: MemoryProviderReadNote;
    /** The IDs from `replaces` that existed in the scope and were removed. */
    readonly replaced: readonly string[];
}
export interface MemoryProviderDeleteNotesRequest {
    readonly scope: MemoryProviderScope;
    readonly ids: readonly string[];
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderDeleteNotesResult {
    /** The IDs from `ids` that existed in the scope and were removed. */
    readonly deleted: readonly string[];
}
export interface MemoryProviderListBySourceSessionRequest {
    readonly sourceSessionId: string;
    /** Optional scope filter; omitted searches every scope the provider holds. */
    readonly scope?: MemoryProviderScope;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderScopedNote {
    readonly scope: MemoryProviderScope;
    readonly note: MemoryProviderReadNote;
}
export interface MemoryProviderListBySourceSessionResult {
    readonly notes: readonly MemoryProviderScopedNote[];
}
export interface MemoryProviderSetLoadRequest {
    readonly scope: MemoryProviderScope;
    readonly id: string;
    readonly load: MemoryNoteLoadKind;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export type MemoryProviderStatus = {
    readonly state: 'ready';
} | {
    readonly state: 'needs-setup';
    readonly message: string;
} | {
    readonly state: 'unavailable';
    readonly message: string;
};
export interface MemoryProviderBaseDefinition {
    /** Stable provider ID within the extension; matches `contributions.memoryProviders[].id` if declared. */
    readonly id: string;
    /** Display name shown in Settings > Memory and provider badges. */
    readonly name: string;
    /** Short description shown in Settings > Memory. */
    readonly description?: string;
    /** Whether the provider stores notes locally or in a cloud service. */
    readonly storageKind: MemoryProviderStorageKind;
    /** Memory scopes supported by this provider (`'personal'`, `'project'`, or both). */
    readonly scopes: readonly MemoryProviderScopeKind[];
    /** Optional settings section contribution ID from this extension to link from Settings > Memory. */
    readonly settingsSectionId?: string;
    /** List notes in a scope. */
    readonly list: (request: MemoryProviderListNotesRequest) => Promise<MemoryProviderListNotesResult>;
    /** Search notes in a scope, best match first, leaving out expired notes. */
    readonly search: (request: MemoryProviderSearchNotesRequest) => Promise<MemoryProviderSearchNotesResult>;
    /**
     * Optional: list notes saved from a specific Session. When omitted, OpenWaggle falls back to
     * scanning `list` across active scopes.
     */
    readonly listBySourceSession?: (request: MemoryProviderListBySourceSessionRequest) => Promise<MemoryProviderListBySourceSessionResult>;
    /**
     * Optional: pin or unpin a note. When omitted, read-only or not, OpenWaggle stores pins
     * host-side and never rewrites the note through `save` to pin it. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user reads.
     */
    readonly setLoad?: (request: MemoryProviderSetLoadRequest) => Promise<void>;
    /**
     * Optional: report whether the provider is ready, needs setup, or is unavailable. When omitted,
     * OpenWaggle treats the provider as ready until an operation fails.
     */
    readonly getStatus?: () => Promise<MemoryProviderStatus>;
}
export interface ReadOnlyMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly: true;
    readonly save?: never;
    readonly delete?: never;
}
export interface ReadWriteMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly?: false;
    /**
     * Add a note, or full-replace an existing note with the same ID, and atomically remove `replaces`.
     * Throw a `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly save: (request: MemoryProviderSaveNoteRequest) => Promise<MemoryProviderSaveNoteResult>;
    /**
     * Delete notes by ID from a scope. Missing IDs are omitted from `deleted`. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly delete: (request: MemoryProviderDeleteNotesRequest) => Promise<MemoryProviderDeleteNotesResult>;
}
export type MemoryProviderDefinition = ReadOnlyMemoryProviderDefinition | ReadWriteMemoryProviderDefinition;
/** Runtime Memory namespace passed on `context.sdk.memory` to `trusted.main` extensions. */
export interface ExtensionMemorySdk {
    /**
     * Register a Memory provider for this extension. Returns an unsubscribe function; calling it
     * (or deactivating the extension) unregisters the provider.
     */
    readonly registerProvider: (definition: MemoryProviderDefinition) => () => void;
    /**
     * Tell OpenWaggle that notes changed outside a tool call (for example from a file watcher), so
     * Settings > Memory reads its providers and notes again. An open Session sees the new notes at
     * its next Run or search; the notes loaded at its start do not change. Omit `providerId` to
     * notify for every provider registered by this extension.
     */
    readonly notifyChanged: (providerId?: string) => void;
}
/**
 * `context.sdk.memory` in a frame (a settings section, side panel or any other contribution that
 * runs in the window). A frame cannot register a provider, but it can tell OpenWaggle that notes
 * changed, for example after a settings action edited them.
 */
export interface ExtensionMemoryNotifierSdk {
    /**
     * Tell OpenWaggle that this extension's notes changed, so active views and open Sessions can
     * refresh. Omit `providerId` to notify for every provider this extension registered. It reaches
     * only this extension's own providers, so no other extension's `providerId` can be named.
     *
     * Allowed for any extension whose manifest declares `contributions.memoryProviders`, with no
     * `capabilities` entry. For any other extension it throws `ExtensionCapabilityError` with the
     * code `undeclared-capability`. Resolves once the Host has accepted the call; a provider that
     * is not running yet is skipped.
     */
    readonly notifyChanged: (providerId?: string) => Promise<void>;
}
/**
 * Returns a Memory provider definition unchanged, preserving its exact read-only or read-write
 * type and checking its shape at compile time.
 */
export declare function defineMemoryProvider<const TProvider extends MemoryProviderDefinition>(provider: TProvider): TProvider;
```

### Declarations from `dist/sqlite.d.ts`

```ts
/**
 * Opt-in Host-managed SQLite capability (`openwaggle.sqlite`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.sqlite` in `openwaggle.extension.json` and call
 * `context.sdk.sqlite?.open(name)` to get an isolated database without bundling native addons.
 */
/** Scalar value accepted as a SQLite bind parameter or returned in a query row. */
export type ExtensionSqliteValue = string | number | boolean | null | Uint8Array;
/** Positional or named SQLite bind parameters. */
export type ExtensionSqliteParams = readonly ExtensionSqliteValue[] | Readonly<Record<string, ExtensionSqliteValue>>;
/** Default row shape returned by `query` and `get` when no explicit `Row` type is supplied. */
export type ExtensionSqliteRow = Readonly<Record<string, ExtensionSqliteValue>>;
export interface ExtensionSqliteStatement {
    readonly sql: string;
    readonly params?: ExtensionSqliteParams;
}
export interface ExtensionSqliteRunResult {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
}
export interface ExtensionSqliteMigration {
    /** Positive integer version applied once in ascending order per database. */
    readonly version: number;
    /** Optional human-readable migration name. */
    readonly name?: string;
    /** One or more SQL statements executed atomically for this version. */
    readonly sql: string | readonly string[];
}
export interface ExtensionSqliteMigrateResult {
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
}
export interface ExtensionSqliteDatabase {
    /** The logical database name passed to `sdk.sqlite.open(name)`. */
    readonly name: string;
    /** Run a SELECT-style query and return every matching row. */
    readonly query: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<readonly Row[]>;
    /** Run a SELECT-style query and return the first matching row, or `undefined` when empty. */
    readonly get: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<Row | undefined>;
    /** Execute one write statement (INSERT, UPDATE, DELETE, DDL). */
    readonly run: (sql: string, params?: ExtensionSqliteParams) => Promise<ExtensionSqliteRunResult>;
    /** Execute a sequence of statements inside one atomic transaction. */
    readonly transaction: (statements: readonly ExtensionSqliteStatement[]) => Promise<readonly ExtensionSqliteRunResult[]>;
    /** Apply any pending numbered schema migrations atomically in ascending version order. */
    readonly migrate: (migrations: readonly ExtensionSqliteMigration[]) => Promise<ExtensionSqliteMigrateResult>;
    /** Close this database handle and release Host resources. */
    readonly close: () => Promise<void>;
}
export interface ExtensionSqliteSdk {
    /**
     * Open or create an extension-scoped SQLite database managed by the OpenWaggle Host.
     * `name` must be a simple identifier of at most 64 characters (letters, digits, `.`, `_`, `-`,
     * starting with a letter or digit) whose part before the first dot is not a name Windows
     * reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).
     */
    readonly open: (name: string) => Promise<ExtensionSqliteDatabase>;
}
```

### Declarations from `dist/types.d.ts`

```ts
export type * from './contribution-types.js';
export type * from './core-types.js';
export type * from './embeddings.js';
export type * from './generated/host-capabilities.js';
export type * from './main-runtime.js';
export type * from './memory.js';
export type * from './openwaggle-types.js';
export type * from './registry-types.js';
export type * from './runtime-types.js';
export type * from './sqlite.js';
export type * from './storage-types.js';
export type * from './validation-types.js';
```

### Declarations from `dist/contribution-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION } from './constants.js';
import type { ExtensionContributionRegistration, ExtensionContributionUnregistration } from './generated/manifest.js';
export type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement, ExtensionInstallSource, } from './generated/manifest.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionNetworkAccessMode = ConstantValue<typeof OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE>;
export type ExtensionRuntimeRegisterContributionPayload = ExtensionContributionRegistration;
export type ExtensionRuntimeUnregisterContributionPayload = ExtensionContributionUnregistration;
```

### Declarations from `dist/constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_BROKER: {
    readonly CAPABILITY: {
        readonly HOST_CONTEXT: 'openwaggle.host.context';
        readonly STORAGE: 'openwaggle.storage';
        readonly STATE: 'openwaggle.state';
        readonly ACTIONS: 'openwaggle.actions';
        readonly SETTINGS: 'openwaggle.settings';
        readonly DOCS: 'openwaggle.docs';
        readonly RUNTIME: 'openwaggle.runtime';
        readonly RESOURCES: 'openwaggle.resources';
        readonly SQLITE: 'openwaggle.sqlite';
        readonly EMBEDDINGS: 'openwaggle.embeddings';
        /** `notifyChanged` from a frame; authorized by `contributions.memoryProviders`, not `capabilities`. */
        readonly MEMORY: 'openwaggle.memory';
    };
    readonly CAPABILITIES: readonly ("openwaggle.actions" | "openwaggle.docs" | "openwaggle.embeddings" | "openwaggle.host.context" | "openwaggle.memory" | "openwaggle.resources" | "openwaggle.runtime" | "openwaggle.settings" | "openwaggle.sqlite" | "openwaggle.state" | "openwaggle.storage")[];
    readonly CAPABILITY_METHODS: readonly [{
        readonly capability: "openwaggle.host.context";
        readonly methods: readonly ["get-scope"];
    }, {
        readonly capability: "openwaggle.storage";
        readonly methods: readonly ["get", "set", "delete", "list"];
    }, {
        readonly capability: "openwaggle.state";
        readonly methods: readonly ["get-state", "read-state"];
    }, {
        readonly capability: "openwaggle.actions";
        readonly methods: readonly ["select-project"];
    }, {
        readonly capability: "openwaggle.settings";
        readonly methods: readonly ["get-settings", "update-settings", "get-setting", "update-setting"];
    }, {
        readonly capability: "openwaggle.docs";
        readonly methods: readonly ["discover-docs", "resolve-docs-topic"];
    }, {
        readonly capability: "openwaggle.runtime";
        readonly methods: readonly ["register-contribution", "unregister-contribution"];
    }, {
        readonly capability: "openwaggle.resources";
        readonly methods: readonly ["list-resources", "publish-resource"];
    }, {
        readonly capability: "openwaggle.sqlite";
        readonly methods: readonly ["open", "query", "get", "run", "transaction", "migrate", "close"];
    }, {
        readonly capability: "openwaggle.embeddings";
        readonly methods: readonly ["info", "embed"];
    }];
    readonly METHOD: {
        readonly GET_SCOPE: 'get-scope';
        readonly GET: 'get';
        readonly SET: 'set';
        readonly DELETE: 'delete';
        readonly LIST: 'list';
        readonly GET_STATE: 'get-state';
        readonly READ_STATE: 'read-state';
        readonly SELECT_PROJECT: 'select-project';
        readonly GET_SETTINGS: 'get-settings';
        readonly UPDATE_SETTINGS: 'update-settings';
        readonly GET_SETTING: 'get-setting';
        readonly UPDATE_SETTING: 'update-setting';
        readonly DISCOVER_DOCS: 'discover-docs';
        readonly RESOLVE_DOCS_TOPIC: 'resolve-docs-topic';
        readonly REGISTER_CONTRIBUTION: 'register-contribution';
        readonly UNREGISTER_CONTRIBUTION: 'unregister-contribution';
        readonly LIST_RESOURCES: 'list-resources';
        readonly PUBLISH_RESOURCE: 'publish-resource';
        readonly OPEN: 'open';
        readonly QUERY: 'query';
        readonly RUN: 'run';
        readonly TRANSACTION: 'transaction';
        readonly MIGRATE: 'migrate';
        readonly CLOSE: 'close';
        readonly INFO: 'info';
        readonly EMBED: 'embed';
        readonly NOTIFY_CHANGED: 'notify-changed';
    };
    readonly METHODS: readonly ("close" | "delete" | "discover-docs" | "embed" | "get" | "get-scope" | "get-setting" | "get-settings" | "get-state" | "info" | "list" | "list-resources" | "migrate" | "notify-changed" | "open" | "publish-resource" | "query" | "read-state" | "register-contribution" | "resolve-docs-topic" | "run" | "select-project" | "set" | "transaction" | "unregister-contribution" | "update-setting" | "update-settings")[];
    readonly FAILURE_CODE: {
        readonly INVALID_INPUT: 'invalid-input';
        readonly INVALID_PAYLOAD: 'invalid-payload';
        readonly UNKNOWN_EXTENSION: 'unknown-extension';
        readonly DISABLED_EXTENSION: 'disabled-extension';
        readonly UNKNOWN_CONTRIBUTION: 'unknown-contribution';
        readonly UNDECLARED_CAPABILITY: 'undeclared-capability';
        readonly UNDECLARED_METHOD: 'undeclared-method';
        readonly UNDECLARED_SCOPE: 'undeclared-scope';
        readonly OUT_OF_SCOPE: 'out-of-scope';
        readonly UNSUPPORTED_CAPABILITY: 'unsupported-capability';
        readonly UNSUPPORTED_METHOD: 'unsupported-method';
        readonly HOST_ERROR: 'host-error';
        readonly TRANSPORT_FAILED: 'transport-failed';
    };
    readonly FAILURE_CODES: readonly ("disabled-extension" | "host-error" | "invalid-input" | "invalid-payload" | "out-of-scope" | "transport-failed" | "undeclared-capability" | "undeclared-method" | "undeclared-scope" | "unknown-contribution" | "unknown-extension" | "unsupported-capability" | "unsupported-method")[];
    readonly OUTCOME: {
        readonly SUCCEEDED: 'succeeded';
        readonly REJECTED: 'rejected';
    };
    readonly OUTCOMES: readonly ("rejected" | "succeeded")[];
    readonly STATE_SELECTOR: {
        readonly CURRENT_PROJECT: 'current-project';
        readonly CURRENT_SESSION: 'current-session';
        readonly CURRENT_BRANCH: 'current-branch';
        readonly RECENT_PROJECTS: 'recent-projects';
        readonly MODEL_PREFERENCES: 'model-preferences';
    };
    readonly STATE_SELECTORS: readonly ("current-branch" | "current-project" | "current-session" | "model-preferences" | "recent-projects")[];
    readonly SETTING_KEY: {
        readonly MODEL_PREFERENCES: 'model-preferences';
        readonly PROJECT_DISPLAY_NAME: 'project-display-name';
    };
    readonly SETTING_KEYS: readonly ("model-preferences" | "project-display-name")[];
};
export declare const OPENWAGGLE_EXTENSION: {
    readonly MANIFEST_FILE: 'openwaggle.extension.json';
    readonly SDK_VERSION: '0.1.0';
    readonly PROJECT_ROOT_SEGMENTS: readonly ['.openwaggle', 'extensions'];
    readonly GLOBAL_EXTENSIONS_DIR: 'extensions';
    readonly SCOPE: {
        readonly GLOBAL_KIND: 'global';
        readonly PROJECT_KIND: 'project';
        readonly GLOBAL_ID: 'global';
    };
    readonly LIMITS: {
        readonly ID_MAX_LENGTH: 96;
        readonly CONTRIBUTION_ID_MAX_LENGTH: 128;
        readonly NAME_MAX_LENGTH: 120;
        readonly DESCRIPTION_MAX_LENGTH: 2000;
        readonly RELATIVE_PATH_MAX_LENGTH: 260;
        readonly NETWORK_ORIGIN_MAX_LENGTH: 300;
        readonly RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH: 120;
        readonly BUILD_COMMAND_MAX_LENGTH: 500;
        readonly BUILD_LOG_MAX_LENGTH: 4000;
        readonly BUILD_COMMAND_TIMEOUT_MS: number;
    };
    readonly PATTERNS: {
        readonly WINDOWS_ABSOLUTE_PATH: RegExp;
        readonly ID: RegExp;
        readonly CONTRIBUTION_ID: RegExp;
        readonly SEMVER_VERSION: RegExp;
    };
    readonly PATH: {
        readonly NUL_CHARACTER: '\0';
        readonly POSIX_SEPARATOR: '/';
        readonly WINDOWS_SEPARATOR: '\\';
        readonly RELATIVE_PARENT_SEGMENT: '..';
        readonly CURRENT_DIRECTORY_SEGMENT: '.';
    };
    readonly RUNTIME_MODULE_PROTOCOL: {
        readonly MODULE_CONTEXT_SEGMENT: '__context__';
    };
    readonly CAPABILITY_SCOPES: readonly ['app', 'project', 'session', 'branch'];
    readonly CONTRIBUTION_FAMILY: {
        readonly COMMANDS: 'commands';
        readonly SLASH_COMMANDS: 'slashCommands';
        readonly ROUTES: 'routes';
        readonly SETTINGS_SECTIONS: 'settingsSections';
        readonly SIDE_PANELS: 'sidePanels';
        readonly DIALOGS: 'dialogs';
        readonly TRANSCRIPT_RENDERERS: 'transcriptRenderers';
        readonly TOOL_RENDERERS: 'toolRenderers';
        readonly CUSTOM_MESSAGE_RENDERERS: 'customMessageRenderers';
        readonly INTERACTION_RENDERERS: 'interactionRenderers';
        readonly STATUS_WIDGETS: 'statusWidgets';
        readonly SESSION_SUMMARY_SECTIONS: 'sessionSummarySections';
    };
    readonly CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands", "routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets", "sessionSummarySections"];
    readonly COMMAND_CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands"];
    readonly CONTRIBUTION_RUNTIME: {
        readonly FEDERATED_MODULE: 'federated-module';
        readonly TRUSTED_RENDERER: 'trusted-renderer';
    };
    readonly CONTRIBUTION_RUNTIMES: readonly ("federated-module" | "trusted-renderer")[];
    readonly EXECUTION_PLACEMENT: {
        readonly HOST_RENDERER: 'host-renderer';
        readonly FRAME: 'frame';
    };
    readonly EXECUTION_PLACEMENTS: readonly ("frame" | "host-renderer")[];
    readonly STORAGE: {
        readonly KIND: {
            readonly STATE: 'state';
            readonly CONFIG: 'config';
        };
        readonly KINDS: readonly ("config" | "state")[];
        readonly SCOPE: {
            readonly GLOBAL_KIND: 'global';
            readonly PROJECT_KIND: 'project';
            readonly GLOBAL_ID: 'global';
        };
        readonly SCOPE_KINDS: readonly ("global" | "project")[];
        readonly KEY_MAX_LENGTH: 160;
    };
    readonly ENTRY_CONTRIBUTION_FAMILIES: readonly ["routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly SLOT_CONTRIBUTION_FAMILIES: readonly ["settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly INSTALL_SOURCE: {
        readonly PREBUILT: 'prebuilt';
        readonly LOCAL_BUILD: 'local-build';
    };
    readonly INSTALL_SOURCES: readonly ("local-build" | "prebuilt")[];
    readonly RUNTIME_REQUIREMENT_TYPE: {
        readonly BINARY: 'binary';
        readonly COMMAND: 'command';
    };
    readonly RUNTIME_REQUIREMENT_TYPES: readonly ("binary" | "command")[];
    readonly MEMORY_PROVIDER: {
        readonly STORAGE_KIND: {
            readonly LOCAL: 'local';
            readonly CLOUD: 'cloud';
        };
        readonly STORAGE_KINDS: readonly ("cloud" | "local")[];
        readonly SCOPE: {
            readonly PERSONAL: 'personal';
            readonly PROJECT: 'project';
        };
        readonly SCOPES: readonly ("personal" | "project")[];
    };
    readonly NETWORK_ACCESS_MODE: {
        readonly BROKERED: 'brokered';
        readonly RESTRICTED: 'restricted';
        readonly DIRECT: 'direct';
    };
    readonly NETWORK_ACCESS_MODES: readonly ("brokered" | "direct" | "restricted")[];
};
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/core-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionCapabilityAuditEntry, ExtensionInvokeFailure } from './generated/broker.js';
export type { ExtensionCapabilityAuditEntry, ExtensionHostContextResult, ExtensionInvokeError, ExtensionInvokeFailure, ExtensionInvokeFailureCode, ExtensionInvokeInput, ExtensionInvokeOutcome, ExtensionInvokeScope, } from './generated/broker.js';
export type { ExtensionInvokeSuccessValue } from './generated/broker-result.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionBrokerCapability = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY>;
export type ExtensionBrokerMethod = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.METHOD>;
export type ExtensionStateSelector = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.STATE_SELECTOR>;
export type ExtensionSettingsKey = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY>;
/**
 * A broker success whose value one operation's decoder has narrowed. The default is a value not
 * decoded yet.
 */
export interface ExtensionInvokeSuccess<TValue = unknown> {
    readonly ok: true;
    readonly value: TValue;
    readonly audit: ExtensionCapabilityAuditEntry;
}
export type ExtensionInvokeResult<TValue = unknown> = ExtensionInvokeSuccess<TValue> | ExtensionInvokeFailure;
```

### Declarations from `dist/generated/broker.d.ts`

```ts
/** Why a broker call failed. */
export type ExtensionInvokeFailureCode = 'disabled-extension' | 'host-error' | 'invalid-input' | 'invalid-payload' | 'out-of-scope' | 'transport-failed' | 'undeclared-capability' | 'undeclared-method' | 'undeclared-scope' | 'unknown-contribution' | 'unknown-extension' | 'unsupported-capability' | 'unsupported-method';
/** Whether the broker ran a call or refused it. */
export type ExtensionInvokeOutcome = 'rejected' | 'succeeded';
/** Where a broker call applies: the app, a project, a session or a branch. */
export type ExtensionInvokeScope = {
    readonly kind: 'app';
} | {
    readonly kind: 'branch';
    readonly projectPath: string;
    readonly sessionId: string;
    readonly branchId: string;
} | {
    readonly kind: 'project';
    readonly projectPath: string;
} | {
    readonly kind: 'session';
    readonly projectPath: string;
    readonly sessionId: string;
};
/** One broker call as the host receives it. */
export type ExtensionInvokeInput = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
};
/** Why the broker refused or failed a call. */
export type ExtensionInvokeError = {
    readonly code: ExtensionInvokeFailureCode;
    readonly message: string;
    readonly issues?: readonly string[];
};
/** The audit record the broker keeps for every call. */
export type ExtensionCapabilityAuditEntry = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly outcome: ExtensionInvokeOutcome;
    readonly timestamp: number;
    readonly failureCode?: ExtensionInvokeFailureCode;
};
/** A broker call that failed. */
export type ExtensionInvokeFailure = {
    readonly ok: false;
    readonly error: ExtensionInvokeError;
    readonly audit?: ExtensionCapabilityAuditEntry;
};
/** The result of `hostContext.getScope`: the scope the host resolved for the contribution. */
export type ExtensionHostContextResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.host.context';
    readonly method: 'get-scope';
    readonly scope: ExtensionInvokeScope;
    readonly declaredScopes: readonly ('app' | 'branch' | 'project' | 'session')[];
};
```

### Declarations from `dist/generated/broker-result.d.ts`

```ts
import type { ExtensionHostContextResult } from './broker.js';
import type { ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicResult } from './docs.js';
import type { ExtensionEmbeddingsEmbedBrokerResult, ExtensionEmbeddingsInfoBrokerResult, ExtensionMemoryNotifyChangedBrokerResult, ExtensionSqliteCloseBrokerResult, ExtensionSqliteGetBrokerResult, ExtensionSqliteMigrateBrokerResult, ExtensionSqliteOpenBrokerResult, ExtensionSqliteQueryBrokerResult, ExtensionSqliteRunBrokerResult, ExtensionSqliteTransactionBrokerResult } from './host-capabilities.js';
import type { ExtensionActionSelectProjectResult, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult } from './openwaggle.js';
import type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './storage.js';
/** Every result value the broker returns, one per capability method. */
export type ExtensionInvokeSuccessValue = ExtensionActionSelectProjectResult | ExtensionDocsDiscoverResult | ExtensionDocsResolveTopicResult | ExtensionEmbeddingsEmbedBrokerResult | ExtensionEmbeddingsInfoBrokerResult | ExtensionHostContextResult | ExtensionMemoryNotifyChangedBrokerResult | ExtensionRuntimeRegisterContributionResult | ExtensionRuntimeUnregisterContributionResult | ExtensionSessionResourcePublishResult | ExtensionSessionResourcesListResult | ExtensionSettingsGetResult | ExtensionSettingsGetSettingResult | ExtensionSettingsUpdateResult | ExtensionSettingsUpdateSettingResult | ExtensionSqliteCloseBrokerResult | ExtensionSqliteGetBrokerResult | ExtensionSqliteMigrateBrokerResult | ExtensionSqliteOpenBrokerResult | ExtensionSqliteQueryBrokerResult | ExtensionSqliteRunBrokerResult | ExtensionSqliteTransactionBrokerResult | ExtensionStateCurrentBranchReadResult | ExtensionStateCurrentProjectReadResult | ExtensionStateCurrentSessionReadResult | ExtensionStateModelPreferencesReadResult | ExtensionStateReadResult | ExtensionStateRecentProjectsReadResult | ExtensionStorageDeleteResult | ExtensionStorageGetResult | ExtensionStorageListResult | ExtensionStorageSetResult;
```

### Declarations from `dist/generated/docs.d.ts`

```ts
export type ExtensionDocsDiscoverPayload = {
    readonly projectPaths?: readonly string[];
    readonly includeExtensions?: boolean;
};
export type ExtensionDocsResolveTopicPayload = {
    readonly topic: string;
};
export type ExtensionDocsDiscoverResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'discover-docs';
    readonly docs: ExtensionDocsDiscoveryView;
};
export type ExtensionDocsResolveTopicResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'resolve-docs-topic';
    readonly resolvedTopic: FirstPartyDocsTopicSummary | null;
};
export type ExtensionDocsDiscoveryView = {
    readonly generatedAt: string;
    readonly bundlePath: string;
    readonly firstPartyTopics: readonly FirstPartyDocsTopicSummary[];
    readonly extensionTopics: readonly {
        readonly topic: string;
        readonly localTopic: string;
        readonly title: string;
        readonly description?: string;
        readonly path: string;
        readonly aliases: readonly string[];
        readonly keywords: readonly string[];
        readonly contentHash: string | null;
        readonly provenance: {
            readonly extensionId: string;
            readonly extensionName: string | null;
            readonly extensionVersion: string | null;
            readonly scope: {
                readonly kind: 'global' | 'project';
                readonly label: string;
                readonly projectPath?: string;
            };
            readonly packagePath: string;
            readonly manifestPath: string;
            readonly path: string;
            readonly packageContentHash: string | null;
            readonly trust: 'trusted' | 'unknown' | 'untrusted';
            readonly lifecycle: 'disabled' | 'enabled' | 'unavailable';
        };
        readonly diagnostics: readonly {
            readonly severity: 'error' | 'warning';
            readonly code: string;
            readonly message: string;
            readonly path?: string;
        }[];
    }[];
    readonly diagnostics: readonly {
        readonly severity: 'error' | 'warning';
        readonly code: string;
        readonly message: string;
        readonly path?: string;
    }[];
};
export type FirstPartyDocsTopicSummary = {
    readonly topic: string;
    readonly source: 'openwaggle' | 'pi';
    readonly group: string;
    readonly title: string;
    readonly description?: string;
    readonly section?: string;
    readonly order: number;
    readonly path: string;
    readonly bundlePath: string;
    readonly sourcePath: string;
    readonly aliases: readonly string[];
    readonly keywords: readonly string[];
    readonly contentHash: string;
};
```

### Declarations from `dist/generated/host-capabilities.d.ts`

```ts
/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'open';
    readonly name: string;
};
/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'query';
    readonly rows: readonly Readonly<Record<string, Uint8Array | boolean | number | string | null>>[];
};
/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'get';
    readonly row: Readonly<Record<string, Uint8Array | boolean | number | string | null>> | null;
};
/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'run';
};
/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'transaction';
    readonly results: readonly {
        readonly changes: number;
        readonly lastInsertRowid: number | string | null;
    }[];
};
/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'migrate';
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
};
/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'close';
    readonly closed: true;
};
/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
};
/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
};
/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.memory';
    readonly method: 'notify-changed';
    readonly notified: true;
};
```

### Declarations from `dist/generated/openwaggle.d.ts`

```ts
import type { ExtensionInvokeScope } from './broker.js';
export type ExtensionModelPrefs = {
    readonly selectedModel: string;
    readonly favoriteModels: readonly string[];
    readonly enabledModels: readonly string[];
    readonly thinkingLevel: string;
};
export type ExtensionProjectView = {
    readonly projectPath: string;
    readonly displayName: string | null;
    readonly active: boolean;
};
export type ExtensionSessionView = {
    readonly sessionId: string;
    readonly title: string;
    readonly projectPath: string | null;
};
export type ExtensionBranchView = {
    readonly branchId: string;
    readonly sessionId: string;
    readonly name: string;
    readonly main: boolean;
    readonly archived: boolean;
};
export type ExtensionStateReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'get-state';
    readonly scope: ExtensionInvokeScope;
    readonly activeProjectPath: string | null;
    readonly currentProject: ExtensionProjectView | null;
    readonly currentSession: ExtensionSessionView | null;
    readonly currentBranch: ExtensionBranchView | null;
    readonly recentProjects: readonly string[];
    readonly modelPreferences: ExtensionModelPrefs;
};
export type ExtensionStateCurrentProjectReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly projectPath: string;
        readonly displayName: string | null;
        readonly active: boolean;
    } | null;
};
export type ExtensionStateCurrentSessionReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly sessionId: string;
        readonly title: string;
        readonly projectPath: string | null;
    } | null;
};
export type ExtensionStateCurrentBranchReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly branchId: string;
        readonly sessionId: string;
        readonly name: string;
        readonly main: boolean;
        readonly archived: boolean;
    } | null;
};
export type ExtensionStateRecentProjectsReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: readonly string[];
};
export type ExtensionStateModelPreferencesReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly selectedModel: string;
        readonly favoriteModels: readonly string[];
        readonly enabledModels: readonly string[];
        readonly thinkingLevel: string;
    };
};
export type ExtensionActionSelectProjectResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.actions';
    readonly method: 'select-project';
    readonly previousProjectPath: string | null;
    readonly projectPath: string;
    readonly recentProjects: readonly string[];
};
export type ExtensionSessionResourceKind = 'change-request' | 'commit' | 'file' | 'image' | 'link' | 'site' | 'tool' | 'web-search';
export type ExtensionSessionResourceRole = 'output' | 'source';
export type ExtensionSessionResourceView = {
    readonly id: string;
    readonly title: string;
    readonly kind: ExtensionSessionResourceKind;
    readonly mimeType: string | null;
    readonly available: boolean;
    readonly isSource: boolean;
    readonly isOutput: boolean;
};
export type ExtensionSessionResourcePublishPayload = {
    readonly key: string;
    readonly title: string;
    readonly kind: 'image' | 'link';
    readonly role: ExtensionSessionResourceRole;
    readonly locator: string;
};
export type ExtensionSessionResourcesListPayload = {
    readonly cursor?: string | null;
    readonly limit?: number;
};
export type ExtensionSessionResourcesListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'list-resources';
    readonly resources: readonly ExtensionSessionResourceView[];
    readonly total: number;
    readonly nextCursor: string | null;
};
export type ExtensionSessionResourcePublishResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'publish-resource';
    readonly resource: ExtensionSessionResourceView;
};
export type ExtensionSettingsView = {
    readonly modelPreferences: ExtensionModelPrefs;
    readonly projectDisplayNames: Readonly<Record<string, string>>;
};
export type ExtensionModelPreferencesSettingsPatch = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
};
export type ExtensionSettingsUpdatePayload = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
    readonly projectDisplayNames?: Readonly<Record<string, string>>;
};
export type ExtensionSettingsGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsUpdateResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsSelectedValue = {
    readonly key: 'model-preferences';
    readonly value: ExtensionModelPrefs;
} | {
    readonly key: 'project-display-name';
    readonly projectPath: string;
    readonly value: string | null;
};
export type ExtensionSettingsGetSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
export type ExtensionSettingsUpdateSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
```

### Declarations from `dist/generated/storage.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** Which package store a call uses: package state or package configuration. */
export type ExtensionStorageKind = 'config' | 'state';
/** Which storage scope a call reads or writes. */
export type ExtensionStorageScopeSelector = 'global' | 'project';
/** The storage scope a result belongs to. */
export type ExtensionStorageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type ExtensionStorageGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'get';
    readonly key: string;
    readonly value: JsonValue;
};
export type ExtensionStorageSetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'set';
    readonly key: string;
    readonly value: JsonValue;
    readonly createdAt: number;
    readonly updatedAt: number;
};
export type ExtensionStorageDeleteResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'delete';
    readonly key: string;
    readonly deleted: true;
};
export type ExtensionStorageListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'list';
    readonly keys: readonly string[];
};
export type ExtensionRuntimeRegisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'register-contribution';
    readonly registeredContributionId: string;
};
export type ExtensionRuntimeUnregisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'unregister-contribution';
    readonly unregisteredContributionId: string;
    readonly unregistered: boolean;
};
```

### Declarations from `dist/main-runtime.d.ts`

```ts
import type { ExtensionMainBrokerSdk } from './sdk-types.js';
/** Whether the extension package was installed globally or for a single project. */
export type ExtensionMainPackageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
/** Identity metadata passed to a `trusted.main` extension's `activate(context)` entrypoint. */
export interface ExtensionMainIdentity {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly packagePath: string;
    readonly scope: ExtensionMainPackageScope;
    readonly contentHash: string;
}
/** Context passed by OpenWaggle to a `trusted.main` extension module's `activate(context)`. */
export interface ExtensionMainRuntimeContext {
    readonly extension: ExtensionMainIdentity;
    readonly sdk: ExtensionMainBrokerSdk;
}
/** Cleanup callback returned by `activate(context)`, run when the extension stops or reloads. */
export type ExtensionMainCleanup = () => void | Promise<void>;
export type ExtensionMainActivateResult = undefined | ExtensionMainCleanup;
/** Entrypoint exported by a `trusted.main` extension module (`export function activate(...)`). */
export type ExtensionMainActivate = (context: ExtensionMainRuntimeContext) => ExtensionMainActivateResult | Promise<ExtensionMainActivateResult>;
/** Module shape loaded from `manifest.trusted.main`. */
export interface ExtensionMainModule {
    readonly activate: ExtensionMainActivate;
}
```

### Declarations from `dist/openwaggle-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionInvokeScope, ExtensionStateSelector } from './core-types.js';
export type { ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, } from './generated/docs.js';
export type * from './generated/openwaggle.js';
/** The result of reading one state selector; each `ExtensionState*ReadResult` narrows it. */
export interface ExtensionSelectedStateReadResult<TValue> {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STATE;
    readonly method: typeof OPENWAGGLE_EXTENSION_BROKER.METHOD.READ_STATE;
    readonly scope: ExtensionInvokeScope;
    readonly selector: ExtensionStateSelector;
    readonly value: TValue;
}
```

### Declarations from `dist/registry-types.d.ts`

```ts
import type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement } from './contribution-types.js';
import type { ExtensionSessionSummaryDisclosure, ExtensionSessionSummaryRow, ExtensionSessionSummaryState } from './generated/manifest.js';
export type ExtensionPackageScopeKind = 'global' | 'project';
export interface ExtensionPackageScopeView {
    readonly kind: ExtensionPackageScopeKind;
    readonly label: string;
    readonly projectPath?: string;
}
export interface ExtensionContributionRegistryEntry {
    readonly extensionId: string;
    readonly extensionName: string;
    readonly extensionVersion: string;
    readonly scope: ExtensionPackageScopeView;
    readonly packagePath: string;
    readonly manifestPath: string;
    readonly contentHash: string;
    readonly projectPaths: readonly string[];
    readonly sessionId?: string;
    readonly appliesToAllRequestedProjects: boolean;
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
    readonly title: string;
    readonly label: string;
    readonly category?: string;
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly declaredScopes?: readonly ExtensionCapabilityScope[];
    readonly networkOrigins?: readonly string[];
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly runtime?: ExtensionContributionRuntime;
    readonly execution?: ExtensionExecutionPlacement;
    readonly entryPath?: string;
    readonly sessionSummary?: {
        readonly placement: 'context' | 'coordination' | 'details';
        readonly disclosure?: ExtensionSessionSummaryDisclosure;
        readonly state?: ExtensionSessionSummaryState;
        readonly rows: readonly ExtensionSessionSummaryRow[];
    };
}
```

### Declarations from `dist/runtime-types.d.ts`

```ts
export type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, } from './generated/storage.js';
```

### Declarations from `dist/storage-types.d.ts`

```ts
import type { ExtensionStorageGetResult } from './generated/storage.js';
export type { ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageKind, ExtensionStorageListResult, ExtensionStorageScope, ExtensionStorageScopeSelector, ExtensionStorageSetResult, } from './generated/storage.js';
/** The fields every storage result carries. */
export type ExtensionStorageResultBase = Pick<ExtensionStorageGetResult, 'extensionId' | 'contributionId' | 'capability' | 'storageKind' | 'storageScope'>;
```

### Declarations from `dist/validation-types.d.ts`

```ts
/**
 * One reason a value failed validation. `path` is the dotted field path the host reports in its
 * diagnostics, such as `contributions.sidePanels.0.icon`, with array items by index, and
 * `(root)` for the value itself. It is empty when reading the value threw, for example from a
 * throwing getter or a Proxy.
 */
export interface ExtensionValidationIssue {
    readonly path: string;
    readonly message: string;
}
/**
 * What a `validate*` helper returns: the valid value, or every issue it found. A valid value may
 * carry `warnings`, for parts OpenWaggle ignores without failing it, such as a manifest's
 * `openUrlSchemes` entry that is not on OpenWaggle's allow list.
 */
export type ExtensionValidationResult<TValue> = {
    readonly success: true;
    readonly value: TValue;
    readonly warnings?: readonly ExtensionValidationIssue[];
} | {
    readonly success: false;
    readonly issues: readonly ExtensionValidationIssue[];
};
```

### Declarations from `dist/syntax.d.ts`

```ts
export type OpenWaggleExtensionSyntaxPriority = 'visible' | 'near-viewport' | 'background';
export interface OpenWaggleExtensionSyntaxHighlightInput {
    readonly source: string;
    readonly language?: string;
    readonly path?: string;
    readonly priority?: OpenWaggleExtensionSyntaxPriority;
}
export interface OpenWaggleExtensionSyntaxToken {
    readonly content: string;
    readonly color?: string;
    readonly backgroundColor?: string;
    readonly fontStyle?: number;
}
export interface OpenWaggleExtensionSyntaxHighlightResult {
    readonly status: 'highlighted' | 'plain-text';
    readonly language: string;
    readonly foreground?: string;
    readonly background?: string;
    readonly lines: readonly (readonly OpenWaggleExtensionSyntaxToken[])[];
    readonly diagnostic?: string;
}
export interface OpenWaggleExtensionSyntaxHighlightOptions {
    readonly signal?: AbortSignal;
}
export interface OpenWaggleExtensionSyntaxSdk {
    readonly highlight: (input: OpenWaggleExtensionSyntaxHighlightInput, options?: OpenWaggleExtensionSyntaxHighlightOptions) => Promise<OpenWaggleExtensionSyntaxHighlightResult>;
}
export declare function createPlainExtensionSyntaxResult(input: {
    readonly source: string;
    readonly language?: string;
    readonly diagnostic?: string;
}): OpenWaggleExtensionSyntaxHighlightResult;
```

### Declarations from `dist/theme.d.ts`

```ts
import type { CreateOpenWaggleExtensionThemeOptions, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry } from './theme-types.js';
export { OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES } from './theme-data.js';
export type { CreateOpenWaggleExtensionThemeOptions, ExtensionThemeCssVariableResolver, OpenWaggleExtensionColorScheme, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry, OpenWaggleExtensionThemeCssVariables, OpenWaggleExtensionThemeTokens, OpenWaggleExtensionTypeScaleEntry, } from './theme-types.js';
export declare function createOpenWaggleExtensionTheme(options?: CreateOpenWaggleExtensionThemeOptions): OpenWaggleExtensionTheme;
export declare function extensionThemeCssVariableEntries(theme: OpenWaggleExtensionTheme): readonly OpenWaggleExtensionThemeCssVariableEntry[];
```

### Declarations from `dist/theme-types.d.ts`

```ts
export type OpenWaggleExtensionColorScheme = 'dark' | 'light' | 'high-contrast-dark' | 'high-contrast-light';
export interface OpenWaggleExtensionTypeScaleEntry {
    readonly fontSize: string;
    readonly lineHeight: string;
}
export interface OpenWaggleExtensionThemeTokens {
    readonly color: {
        readonly background: string;
        readonly surface: string;
        readonly surfaceRaised: string;
        readonly surfaceHover: string;
        readonly surfaceActive: string;
        readonly border: string;
        readonly borderStrong: string;
        readonly text: string;
        readonly textSubtle: string;
        readonly textMuted: string;
        readonly textDim: string;
        readonly accent: string;
        readonly accentDim: string;
        readonly success: string;
        readonly danger: string;
        readonly dangerText: string;
        readonly warning: string;
        readonly info: string;
        readonly infoText: string;
        readonly review: string;
        readonly plan: string;
        readonly progress: string;
        readonly neutral: string;
    };
    readonly typography: {
        readonly sansFamily: string;
        readonly monoFamily: string;
        readonly typeScale: {
            readonly xs: OpenWaggleExtensionTypeScaleEntry;
            readonly sm: OpenWaggleExtensionTypeScaleEntry;
            readonly base: OpenWaggleExtensionTypeScaleEntry;
            readonly lg: OpenWaggleExtensionTypeScaleEntry;
            readonly xl: OpenWaggleExtensionTypeScaleEntry;
            readonly twoXl: OpenWaggleExtensionTypeScaleEntry;
        };
    };
    readonly spacing: {
        readonly unit: string;
    };
    readonly radius: {
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
        readonly threeXl: string;
        readonly fourXl: string;
    };
    readonly shadow: {
        readonly twoXs: string;
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
    };
    readonly focus: {
        readonly ring: string;
        readonly shadow: string;
    };
}
export type OpenWaggleExtensionThemeCssVariables = OpenWaggleExtensionThemeTokens;
export interface OpenWaggleExtensionTheme {
    readonly colorScheme: OpenWaggleExtensionColorScheme;
    readonly tokens: OpenWaggleExtensionThemeTokens;
    readonly cssVariables: OpenWaggleExtensionThemeCssVariables;
}
export interface OpenWaggleExtensionThemeCssVariableEntry {
    readonly name: string;
    readonly value: string;
}
export type ExtensionThemeCssVariableResolver = (cssVariable: string, fallback: string) => string;
export interface CreateOpenWaggleExtensionThemeOptions {
    readonly colorScheme?: OpenWaggleExtensionColorScheme;
    readonly resolveCssVariable?: ExtensionThemeCssVariableResolver;
}
```

### Declarations from `dist/theme-data.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--ow-color-background';
        readonly surface: '--ow-color-surface';
        readonly surfaceRaised: '--ow-color-surface-raised';
        readonly surfaceHover: '--ow-color-surface-hover';
        readonly surfaceActive: '--ow-color-surface-active';
        readonly border: '--ow-color-border';
        readonly borderStrong: '--ow-color-border-strong';
        readonly text: '--ow-color-text';
        readonly textSubtle: '--ow-color-text-subtle';
        readonly textMuted: '--ow-color-text-muted';
        readonly textDim: '--ow-color-text-dim';
        readonly accent: '--ow-color-accent';
        readonly accentDim: '--ow-color-accent-dim';
        readonly success: '--ow-color-success';
        readonly danger: '--ow-color-danger';
        readonly dangerText: '--ow-color-danger-text';
        readonly warning: '--ow-color-warning';
        readonly info: '--ow-color-info';
        readonly infoText: '--ow-color-info-text';
        readonly review: '--ow-color-review';
        readonly plan: '--ow-color-plan';
        readonly progress: '--ow-color-progress';
        readonly neutral: '--ow-color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--ow-font-family-sans';
        readonly monoFamily: '--ow-font-family-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--ow-text-xs';
                readonly lineHeight: '--ow-text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--ow-text-sm';
                readonly lineHeight: '--ow-text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--ow-text-base';
                readonly lineHeight: '--ow-text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--ow-text-lg';
                readonly lineHeight: '--ow-text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--ow-text-xl';
                readonly lineHeight: '--ow-text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--ow-text-2xl';
                readonly lineHeight: '--ow-text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--ow-spacing';
    };
    readonly radius: {
        readonly xs: '--ow-radius-xs';
        readonly sm: '--ow-radius-sm';
        readonly md: '--ow-radius-md';
        readonly lg: '--ow-radius-lg';
        readonly xl: '--ow-radius-xl';
        readonly twoXl: '--ow-radius-2xl';
        readonly threeXl: '--ow-radius-3xl';
        readonly fourXl: '--ow-radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--ow-shadow-2xs';
        readonly xs: '--ow-shadow-xs';
        readonly sm: '--ow-shadow-sm';
        readonly md: '--ow-shadow-md';
        readonly lg: '--ow-shadow-lg';
        readonly xl: '--ow-shadow-xl';
        readonly twoXl: '--ow-shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--ow-focus-ring';
        readonly shadow: '--ow-focus-shadow';
    };
};
export declare const DEFAULT_EXTENSION_THEME_TOKENS: {
    readonly color: {
        readonly background: '#141719';
        readonly surface: '#1a1d22';
        readonly surfaceRaised: '#20242b';
        readonly surfaceHover: '#262b33';
        readonly surfaceActive: '#2b313a';
        readonly border: '#1e2229';
        readonly borderStrong: '#2a3240';
        readonly text: '#e7e9ee';
        readonly textSubtle: '#c9cdd6';
        readonly textMuted: '#9098a8';
        readonly textDim: '#8f98a8';
        readonly accent: '#f5a623';
        readonly accentDim: '#d18a2c';
        readonly success: '#4caf72';
        readonly danger: '#ef4444';
        readonly dangerText: '#f87171';
        readonly warning: '#f97316';
        readonly info: '#3b82f6';
        readonly infoText: '#60a5fa';
        readonly review: '#a78bfa';
        readonly plan: '#e879f9';
        readonly progress: '#7dd3fc';
        readonly neutral: '#9098a8';
    };
    readonly typography: {
        readonly sansFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
        readonly monoFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '0.75rem';
                readonly lineHeight: 'calc(1 / 0.75)';
            };
            readonly sm: {
                readonly fontSize: '0.875rem';
                readonly lineHeight: 'calc(1.25 / 0.875)';
            };
            readonly base: {
                readonly fontSize: '1rem';
                readonly lineHeight: 'calc(1.5 / 1)';
            };
            readonly lg: {
                readonly fontSize: '1.125rem';
                readonly lineHeight: 'calc(1.75 / 1.125)';
            };
            readonly xl: {
                readonly fontSize: '1.25rem';
                readonly lineHeight: 'calc(1.75 / 1.25)';
            };
            readonly twoXl: {
                readonly fontSize: '1.5rem';
                readonly lineHeight: 'calc(2 / 1.5)';
            };
        };
    };
    readonly spacing: {
        readonly unit: '0.25rem';
    };
    readonly radius: {
        readonly xs: '0.125rem';
        readonly sm: '0.25rem';
        readonly md: '0.375rem';
        readonly lg: '0.5rem';
        readonly xl: '0.75rem';
        readonly twoXl: '1rem';
        readonly threeXl: '1.5rem';
        readonly fourXl: '2rem';
    };
    readonly shadow: {
        readonly twoXs: '0 1px rgb(0 0 0 / 0.05)';
        readonly xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)';
        readonly sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)';
        readonly md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)';
        readonly lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)';
        readonly xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)';
        readonly twoXl: '0 25px 50px -12px rgb(0 0 0 / 0.25)';
    };
    readonly focus: {
        readonly ring: 'transparent';
        readonly shadow: 'none';
    };
};
export declare const SOURCE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--color-bg';
        readonly surface: '--color-bg-secondary';
        readonly surfaceRaised: '--color-bg-tertiary';
        readonly surfaceHover: '--color-bg-hover';
        readonly surfaceActive: '--color-bg-active';
        readonly border: '--color-border';
        readonly borderStrong: '--color-border-light';
        readonly text: '--color-text-primary';
        readonly textSubtle: '--color-text-secondary';
        readonly textMuted: '--color-text-tertiary';
        readonly textDim: '--color-text-muted';
        readonly accent: '--color-accent';
        readonly accentDim: '--color-accent-dim';
        readonly success: '--color-success';
        readonly danger: '--color-error';
        readonly dangerText: '--color-error-text';
        readonly warning: '--color-warning';
        readonly info: '--color-info';
        readonly infoText: '--color-info-text';
        readonly review: '--color-review';
        readonly plan: '--color-plan';
        readonly progress: '--color-progress';
        readonly neutral: '--color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--font-sans';
        readonly monoFamily: '--font-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--text-xs';
                readonly lineHeight: '--text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--text-sm';
                readonly lineHeight: '--text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--text-base';
                readonly lineHeight: '--text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--text-lg';
                readonly lineHeight: '--text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--text-xl';
                readonly lineHeight: '--text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--text-2xl';
                readonly lineHeight: '--text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--spacing';
    };
    readonly radius: {
        readonly xs: '--radius-xs';
        readonly sm: '--radius-sm';
        readonly md: '--radius-md';
        readonly lg: '--radius-lg';
        readonly xl: '--radius-xl';
        readonly twoXl: '--radius-2xl';
        readonly threeXl: '--radius-3xl';
        readonly fourXl: '--radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--shadow-2xs';
        readonly xs: '--shadow-xs';
        readonly sm: '--shadow-sm';
        readonly md: '--shadow-md';
        readonly lg: '--shadow-lg';
        readonly xl: '--shadow-xl';
        readonly twoXl: '--shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--focus-ring';
        readonly shadow: '--focus-shadow';
    };
};
export declare const EXTENSION_THEME_COLOR_KEYS: readonly ['background', 'surface', 'surfaceRaised', 'surfaceHover', 'surfaceActive', 'border', 'borderStrong', 'text', 'textSubtle', 'textMuted', 'textDim', 'accent', 'accentDim', 'success', 'danger', 'dangerText', 'warning', 'info', 'infoText', 'review', 'plan', 'progress', 'neutral'];
export declare const EXTENSION_THEME_TYPE_SCALE_KEYS: readonly ['xs', 'sm', 'base', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_TYPE_SCALE_ENTRY_KEYS: readonly ['fontSize', 'lineHeight'];
export declare const EXTENSION_THEME_SPACING_KEYS: readonly ['unit'];
export declare const EXTENSION_THEME_RADIUS_KEYS: readonly ['xs', 'sm', 'md', 'lg', 'xl', 'twoXl', 'threeXl', 'fourXl'];
export declare const EXTENSION_THEME_SHADOW_KEYS: readonly ['twoXs', 'xs', 'sm', 'md', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_FOCUS_KEYS: readonly ['ring', 'shadow'];
```

### Declarations from `dist/ui.d.ts`

```ts
export type { OpenWaggleExtensionUiButtonVariant, OpenWaggleExtensionUiTone, } from './ui-constants.js';
export { OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, } from './ui-constants.js';
export type OpenWaggleExtensionClassNamePart = string | false | null | undefined;
export declare function openWaggleExtensionClassName(...parts: readonly OpenWaggleExtensionClassNamePart[]): string;
export type { CreateOpenWaggleExtensionUiStylesheetOptions } from './ui-stylesheet.js';
export { createOpenWaggleExtensionUiStylesheet, extensionThemeCssVariableDeclarations, } from './ui-stylesheet.js';
```

### Declarations from `dist/ui-constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_UI_CLASS_NAMES: {
    readonly root: 'ow-extension-root';
    readonly panel: 'ow-extension-panel';
    readonly stack: 'ow-extension-stack';
    readonly row: 'ow-extension-row';
    readonly heading: 'ow-extension-heading';
    readonly text: 'ow-extension-text';
    readonly muted: 'ow-extension-muted';
    readonly divider: 'ow-extension-divider';
    readonly button: 'ow-extension-button';
    readonly input: 'ow-extension-input';
    readonly textarea: 'ow-extension-textarea';
    readonly select: 'ow-extension-select';
    readonly checkbox: 'ow-extension-checkbox';
    readonly badge: 'ow-extension-badge';
    readonly field: 'ow-extension-field';
    readonly alert: 'ow-extension-alert';
    readonly syntaxBlock: 'ow-syntax-block';
    readonly syntaxLineNumber: 'ow-syntax-line-number';
};
export declare const OPENWAGGLE_EXTENSION_UI_ATTRIBUTES: {
    readonly tone: 'data-ow-tone';
    readonly variant: 'data-ow-variant';
};
export type OpenWaggleExtensionUiTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
export type OpenWaggleExtensionUiButtonVariant = 'primary' | 'secondary' | 'ghost';
```

### Declarations from `dist/ui-stylesheet.d.ts`

```ts
import type { OpenWaggleExtensionTheme } from './theme-types.js';
export interface CreateOpenWaggleExtensionUiStylesheetOptions {
    readonly theme?: OpenWaggleExtensionTheme;
    readonly scopeSelector?: string;
    readonly includeThemeVariables?: boolean;
}
export declare function extensionThemeCssVariableDeclarations(theme?: OpenWaggleExtensionTheme): string;
export declare function createOpenWaggleExtensionUiStylesheet(options?: CreateOpenWaggleExtensionUiStylesheetOptions): string;
```

## Export `./docs`

Types: `dist/docs.d.ts`

### Declarations from `dist/docs.d.ts`

```ts
export type * from './generated/docs.js';
```

### Declarations from `dist/generated/docs.d.ts`

```ts
export type ExtensionDocsDiscoverPayload = {
    readonly projectPaths?: readonly string[];
    readonly includeExtensions?: boolean;
};
export type ExtensionDocsResolveTopicPayload = {
    readonly topic: string;
};
export type ExtensionDocsDiscoverResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'discover-docs';
    readonly docs: ExtensionDocsDiscoveryView;
};
export type ExtensionDocsResolveTopicResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'resolve-docs-topic';
    readonly resolvedTopic: FirstPartyDocsTopicSummary | null;
};
export type ExtensionDocsDiscoveryView = {
    readonly generatedAt: string;
    readonly bundlePath: string;
    readonly firstPartyTopics: readonly FirstPartyDocsTopicSummary[];
    readonly extensionTopics: readonly {
        readonly topic: string;
        readonly localTopic: string;
        readonly title: string;
        readonly description?: string;
        readonly path: string;
        readonly aliases: readonly string[];
        readonly keywords: readonly string[];
        readonly contentHash: string | null;
        readonly provenance: {
            readonly extensionId: string;
            readonly extensionName: string | null;
            readonly extensionVersion: string | null;
            readonly scope: {
                readonly kind: 'global' | 'project';
                readonly label: string;
                readonly projectPath?: string;
            };
            readonly packagePath: string;
            readonly manifestPath: string;
            readonly path: string;
            readonly packageContentHash: string | null;
            readonly trust: 'trusted' | 'unknown' | 'untrusted';
            readonly lifecycle: 'disabled' | 'enabled' | 'unavailable';
        };
        readonly diagnostics: readonly {
            readonly severity: 'error' | 'warning';
            readonly code: string;
            readonly message: string;
            readonly path?: string;
        }[];
    }[];
    readonly diagnostics: readonly {
        readonly severity: 'error' | 'warning';
        readonly code: string;
        readonly message: string;
        readonly path?: string;
    }[];
};
export type FirstPartyDocsTopicSummary = {
    readonly topic: string;
    readonly source: 'openwaggle' | 'pi';
    readonly group: string;
    readonly title: string;
    readonly description?: string;
    readonly section?: string;
    readonly order: number;
    readonly path: string;
    readonly bundlePath: string;
    readonly sourcePath: string;
    readonly aliases: readonly string[];
    readonly keywords: readonly string[];
    readonly contentHash: string;
};
```

## Export `./json`

Types: `dist/json.d.ts`

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

## Export `./runtime`

Types: `dist/runtime.d.ts`

### Declarations from `dist/runtime.d.ts`

```ts
export type { ExtensionContributionRegistration, ExtensionContributionUnregistration, } from './generated/manifest.js';
export type * from './runtime-types.js';
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/runtime-types.d.ts`

```ts
export type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, } from './generated/storage.js';
```

### Declarations from `dist/generated/storage.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** Which package store a call uses: package state or package configuration. */
export type ExtensionStorageKind = 'config' | 'state';
/** Which storage scope a call reads or writes. */
export type ExtensionStorageScopeSelector = 'global' | 'project';
/** The storage scope a result belongs to. */
export type ExtensionStorageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type ExtensionStorageGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'get';
    readonly key: string;
    readonly value: JsonValue;
};
export type ExtensionStorageSetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'set';
    readonly key: string;
    readonly value: JsonValue;
    readonly createdAt: number;
    readonly updatedAt: number;
};
export type ExtensionStorageDeleteResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'delete';
    readonly key: string;
    readonly deleted: true;
};
export type ExtensionStorageListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'list';
    readonly keys: readonly string[];
};
export type ExtensionRuntimeRegisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'register-contribution';
    readonly registeredContributionId: string;
};
export type ExtensionRuntimeUnregisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'unregister-contribution';
    readonly unregisteredContributionId: string;
    readonly unregistered: boolean;
};
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

## Export `./syntax`

Types: `dist/syntax.d.ts`

### Declarations from `dist/syntax.d.ts`

```ts
export type OpenWaggleExtensionSyntaxPriority = 'visible' | 'near-viewport' | 'background';
export interface OpenWaggleExtensionSyntaxHighlightInput {
    readonly source: string;
    readonly language?: string;
    readonly path?: string;
    readonly priority?: OpenWaggleExtensionSyntaxPriority;
}
export interface OpenWaggleExtensionSyntaxToken {
    readonly content: string;
    readonly color?: string;
    readonly backgroundColor?: string;
    readonly fontStyle?: number;
}
export interface OpenWaggleExtensionSyntaxHighlightResult {
    readonly status: 'highlighted' | 'plain-text';
    readonly language: string;
    readonly foreground?: string;
    readonly background?: string;
    readonly lines: readonly (readonly OpenWaggleExtensionSyntaxToken[])[];
    readonly diagnostic?: string;
}
export interface OpenWaggleExtensionSyntaxHighlightOptions {
    readonly signal?: AbortSignal;
}
export interface OpenWaggleExtensionSyntaxSdk {
    readonly highlight: (input: OpenWaggleExtensionSyntaxHighlightInput, options?: OpenWaggleExtensionSyntaxHighlightOptions) => Promise<OpenWaggleExtensionSyntaxHighlightResult>;
}
export declare function createPlainExtensionSyntaxResult(input: {
    readonly source: string;
    readonly language?: string;
    readonly diagnostic?: string;
}): OpenWaggleExtensionSyntaxHighlightResult;
```

## Export `./testing`

Types: `dist/testing.d.ts`

### Declarations from `dist/testing.d.ts`

```ts
/**
 * Broker SDK factories for extension tests and standalone previews. Inside OpenWaggle the host
 * passes the broker SDK as `context.sdk`; build one here over a transport you control to test code
 * that takes it. This entry bundles the SDK's result decoders.
 */
export { createExtensionBrokerSdk, createExtensionBrokerSdkFromInvoke, createExtensionMainBrokerSdkFromInvoke, toInvokeInput, } from './internal/broker-sdk.js';
export { createExtensionEmbeddingsSdk } from './internal/embeddings-sdk.js';
export { type MemoryProviderContractTestContext, type MemoryProviderContractTestRunner, type MemoryProviderRefusedWriteCase, type RunMemoryProviderContractTestsOptions, runMemoryProviderContractTests, } from './internal/memory-contract-suite.js';
export { createRuntimeContributionSdk } from './internal/runtime-sdk.js';
export { createExtensionSqliteSdk } from './internal/sqlite-sdk.js';
export type { CreateOpenWaggleSdkOptions, ExtensionBrokerSdk, ExtensionBrokerTransport, ExtensionMainBrokerSdk, ExtensionSdkIdentity, ExtensionSdkInvoke, ExtensionSdkInvokeRequest, } from './sdk-types.js';
```

### Declarations from `dist/internal/broker-sdk.d.ts`

```ts
import type { ExtensionMemorySdk } from '../memory.js';
import type { CreateOpenWaggleSdkOptions, ExtensionBrokerSdk, ExtensionBrokerTransport, ExtensionMainBrokerSdk, ExtensionSdkIdentity, ExtensionSdkInvoke, ExtensionSdkInvokeRequest } from '../sdk-types.js';
import type { ExtensionInvokeInput } from '../types.js';
export declare const toInvokeInput: (identity: ExtensionSdkIdentity, request: ExtensionSdkInvokeRequest) => ExtensionInvokeInput;
/** The broker SDK of a frame; its `memory` brokers `notifyChanged` to the Host. */
export declare function createExtensionBrokerSdkFromInvoke(invoke: ExtensionSdkInvoke, options?: CreateOpenWaggleSdkOptions): ExtensionBrokerSdk;
/**
 * The broker SDK of a `trusted.main` module. Its `memory` is the in-process one the Host built
 * over its provider registry, and is left out when the Host has none.
 */
export declare function createExtensionMainBrokerSdkFromInvoke(invoke: ExtensionSdkInvoke, options?: CreateOpenWaggleSdkOptions & {
    readonly memory?: ExtensionMemorySdk;
}): ExtensionMainBrokerSdk;
export declare function createExtensionBrokerSdk(transport: ExtensionBrokerTransport, identity: ExtensionSdkIdentity, options?: CreateOpenWaggleSdkOptions): ExtensionBrokerSdk;
```

### Declarations from `dist/memory.d.ts`

```ts
/**
 * Memory provider contract for OpenWaggle extensions (ADR 0097).
 *
 * Extensions register Memory providers dynamically at run time from their `trusted.main` module
 * through `context.sdk.memory.registerProvider(...)`, and may also declare static metadata under
 * `contributions.memoryProviders` in `openwaggle.extension.json`. All operations use plain async
 * TypeScript functions with no Effect dependency.
 */
export type MemoryProviderStorageKind = 'local' | 'cloud';
export type MemoryProviderScopeKind = 'personal' | 'project';
export type MemoryProviderScope = {
    readonly kind: 'personal';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type MemoryNoteLoadKind = 'always' | 'on-demand';
export type MemoryNoteAuthor = 'agent' | 'user';
export type MemoryNoteExpiryFilter = 'current' | 'expired' | 'all';
/**
 * A Note returned by a Memory provider. Only `id` and `text` are required; OpenWaggle fills
 * sensible defaults for omitted fields (such as `load: 'on-demand'`).
 */
export interface MemoryProviderReadNote {
    /** Provider-owned non-empty string identifier for this note. */
    readonly id: string;
    /** One-line note text shown to the agent and in the Memory page. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or only on search. Defaults to `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note, when known. */
    readonly sourceSessionId?: string;
    /** External source label (for example an imported file or vault path). */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt?: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt?: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy?: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
    /** Marks an individual note as read-only even when served by a read-write provider. */
    readonly readOnly?: true;
    /** Optional provider folder or grouping label shown in the Memory page. */
    readonly folder?: string;
    /**
     * Optional link that opens the source note: an `https:` link opens in the user's browser. A link
     * with a scheme the manifest declares in `openUrlSchemes` (`obsidian://open?vault=…&file=…`)
     * opens in the app that handles it, once the user allows that scheme for this extension. Any
     * other scheme is dropped, and the note shows no link.
     */
    readonly openUrl?: string;
}
/** A Note passed by OpenWaggle when saving to a read-write Memory provider. */
export interface MemoryProviderWriteNote {
    /** Note ID chosen by OpenWaggle, or an existing provider ID when updating a note in place. */
    readonly id: string;
    /** One-line note text. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or is searched on demand. */
    readonly load: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note; omitted for notes written in Settings. */
    readonly sourceSessionId?: string;
    /** External source label preserved across imports or migrations. */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
}
export interface MemoryProviderListNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Filter by load kind; omitted lists both `'always'` and `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Filter by expiry; defaults to `'current'` (excludes expired notes). */
    readonly expiry?: MemoryNoteExpiryFilter;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderListNotesResult {
    readonly notes: readonly MemoryProviderReadNote[];
}
export interface MemoryProviderSearchNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Search words, already scrubbed of secrets by OpenWaggle. */
    readonly query: string;
    /** Maximum number of results to return. */
    readonly limit?: number;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSearchResult {
    readonly note: MemoryProviderReadNote;
    /** Provider-specific relevance score (higher is more relevant). */
    readonly score?: number;
    /** Optional matching excerpt or passage for long documents such as vault notes. */
    readonly passage?: string;
}
export interface MemoryProviderSearchNotesResult {
    readonly results: readonly MemoryProviderSearchResult[];
}
export interface MemoryProviderSaveNoteRequest {
    readonly scope: MemoryProviderScope;
    /** Added when its ID is new; full replace when the scope already holds a note with that ID. */
    readonly note: MemoryProviderWriteNote;
    /** Note IDs this save replaces or merges, removed in the same operation. */
    readonly replaces?: readonly string[];
    /** Previous scope when moving a note between scopes (for example Project to Personal). */
    readonly movedFrom?: MemoryProviderScope;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSaveNoteResult {
    readonly note: MemoryProviderReadNote;
    /** The IDs from `replaces` that existed in the scope and were removed. */
    readonly replaced: readonly string[];
}
export interface MemoryProviderDeleteNotesRequest {
    readonly scope: MemoryProviderScope;
    readonly ids: readonly string[];
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderDeleteNotesResult {
    /** The IDs from `ids` that existed in the scope and were removed. */
    readonly deleted: readonly string[];
}
export interface MemoryProviderListBySourceSessionRequest {
    readonly sourceSessionId: string;
    /** Optional scope filter; omitted searches every scope the provider holds. */
    readonly scope?: MemoryProviderScope;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderScopedNote {
    readonly scope: MemoryProviderScope;
    readonly note: MemoryProviderReadNote;
}
export interface MemoryProviderListBySourceSessionResult {
    readonly notes: readonly MemoryProviderScopedNote[];
}
export interface MemoryProviderSetLoadRequest {
    readonly scope: MemoryProviderScope;
    readonly id: string;
    readonly load: MemoryNoteLoadKind;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export type MemoryProviderStatus = {
    readonly state: 'ready';
} | {
    readonly state: 'needs-setup';
    readonly message: string;
} | {
    readonly state: 'unavailable';
    readonly message: string;
};
export interface MemoryProviderBaseDefinition {
    /** Stable provider ID within the extension; matches `contributions.memoryProviders[].id` if declared. */
    readonly id: string;
    /** Display name shown in Settings > Memory and provider badges. */
    readonly name: string;
    /** Short description shown in Settings > Memory. */
    readonly description?: string;
    /** Whether the provider stores notes locally or in a cloud service. */
    readonly storageKind: MemoryProviderStorageKind;
    /** Memory scopes supported by this provider (`'personal'`, `'project'`, or both). */
    readonly scopes: readonly MemoryProviderScopeKind[];
    /** Optional settings section contribution ID from this extension to link from Settings > Memory. */
    readonly settingsSectionId?: string;
    /** List notes in a scope. */
    readonly list: (request: MemoryProviderListNotesRequest) => Promise<MemoryProviderListNotesResult>;
    /** Search notes in a scope, best match first, leaving out expired notes. */
    readonly search: (request: MemoryProviderSearchNotesRequest) => Promise<MemoryProviderSearchNotesResult>;
    /**
     * Optional: list notes saved from a specific Session. When omitted, OpenWaggle falls back to
     * scanning `list` across active scopes.
     */
    readonly listBySourceSession?: (request: MemoryProviderListBySourceSessionRequest) => Promise<MemoryProviderListBySourceSessionResult>;
    /**
     * Optional: pin or unpin a note. When omitted, read-only or not, OpenWaggle stores pins
     * host-side and never rewrites the note through `save` to pin it. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user reads.
     */
    readonly setLoad?: (request: MemoryProviderSetLoadRequest) => Promise<void>;
    /**
     * Optional: report whether the provider is ready, needs setup, or is unavailable. When omitted,
     * OpenWaggle treats the provider as ready until an operation fails.
     */
    readonly getStatus?: () => Promise<MemoryProviderStatus>;
}
export interface ReadOnlyMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly: true;
    readonly save?: never;
    readonly delete?: never;
}
export interface ReadWriteMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly?: false;
    /**
     * Add a note, or full-replace an existing note with the same ID, and atomically remove `replaces`.
     * Throw a `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly save: (request: MemoryProviderSaveNoteRequest) => Promise<MemoryProviderSaveNoteResult>;
    /**
     * Delete notes by ID from a scope. Missing IDs are omitted from `deleted`. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly delete: (request: MemoryProviderDeleteNotesRequest) => Promise<MemoryProviderDeleteNotesResult>;
}
export type MemoryProviderDefinition = ReadOnlyMemoryProviderDefinition | ReadWriteMemoryProviderDefinition;
/** Runtime Memory namespace passed on `context.sdk.memory` to `trusted.main` extensions. */
export interface ExtensionMemorySdk {
    /**
     * Register a Memory provider for this extension. Returns an unsubscribe function; calling it
     * (or deactivating the extension) unregisters the provider.
     */
    readonly registerProvider: (definition: MemoryProviderDefinition) => () => void;
    /**
     * Tell OpenWaggle that notes changed outside a tool call (for example from a file watcher), so
     * Settings > Memory reads its providers and notes again. An open Session sees the new notes at
     * its next Run or search; the notes loaded at its start do not change. Omit `providerId` to
     * notify for every provider registered by this extension.
     */
    readonly notifyChanged: (providerId?: string) => void;
}
/**
 * `context.sdk.memory` in a frame (a settings section, side panel or any other contribution that
 * runs in the window). A frame cannot register a provider, but it can tell OpenWaggle that notes
 * changed, for example after a settings action edited them.
 */
export interface ExtensionMemoryNotifierSdk {
    /**
     * Tell OpenWaggle that this extension's notes changed, so active views and open Sessions can
     * refresh. Omit `providerId` to notify for every provider this extension registered. It reaches
     * only this extension's own providers, so no other extension's `providerId` can be named.
     *
     * Allowed for any extension whose manifest declares `contributions.memoryProviders`, with no
     * `capabilities` entry. For any other extension it throws `ExtensionCapabilityError` with the
     * code `undeclared-capability`. Resolves once the Host has accepted the call; a provider that
     * is not running yet is skipped.
     */
    readonly notifyChanged: (providerId?: string) => Promise<void>;
}
/**
 * Returns a Memory provider definition unchanged, preserving its exact read-only or read-write
 * type and checking its shape at compile time.
 */
export declare function defineMemoryProvider<const TProvider extends MemoryProviderDefinition>(provider: TProvider): TProvider;
```

### Declarations from `dist/sdk-types.d.ts`

```ts
import type { ExtensionEmbeddingsSdk } from './embeddings.js';
import type { JsonValue } from './json.js';
import type { ExtensionMemoryNotifierSdk, ExtensionMemorySdk } from './memory.js';
import type { ExtensionSqliteSdk } from './sqlite.js';
import type { ExtensionActionSelectProjectResult, ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, ExtensionInvokeFailure, ExtensionInvokeInput, ExtensionInvokeResult, ExtensionInvokeScope, ExtensionInvokeSuccess, ExtensionModelPreferencesSettingsPatch, ExtensionRuntimeRegisterContributionPayload, ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionPayload, ExtensionRuntimeUnregisterContributionResult, ExtensionSessionResourcePublishPayload, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListPayload, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdatePayload, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './types.js';
export type ExtensionOperationSuccess<TValue> = ExtensionInvokeSuccess<TValue>;
export type ExtensionStorageGetOperationResult = ExtensionOperationSuccess<ExtensionStorageGetResult> | ExtensionInvokeFailure;
export type ExtensionStorageSetOperationResult = ExtensionOperationSuccess<ExtensionStorageSetResult> | ExtensionInvokeFailure;
export type ExtensionStorageDeleteOperationResult = ExtensionOperationSuccess<ExtensionStorageDeleteResult> | ExtensionInvokeFailure;
export type ExtensionStorageListOperationResult = ExtensionOperationSuccess<ExtensionStorageListResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeRegisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeRegisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeUnregisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeUnregisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionStateReadOperationResult = ExtensionOperationSuccess<ExtensionStateReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentProjectReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentProjectReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentSessionReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentSessionReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentBranchReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentBranchReadResult> | ExtensionInvokeFailure;
export type ExtensionStateRecentProjectsReadOperationResult = ExtensionOperationSuccess<ExtensionStateRecentProjectsReadResult> | ExtensionInvokeFailure;
export type ExtensionStateModelPreferencesReadOperationResult = ExtensionOperationSuccess<ExtensionStateModelPreferencesReadResult> | ExtensionInvokeFailure;
export type ExtensionSelectProjectOperationResult = ExtensionOperationSuccess<ExtensionActionSelectProjectResult> | ExtensionInvokeFailure;
export type ExtensionDocsDiscoverOperationResult = ExtensionOperationSuccess<ExtensionDocsDiscoverResult> | ExtensionInvokeFailure;
export type ExtensionDocsResolveTopicOperationResult = ExtensionOperationSuccess<ExtensionDocsResolveTopicResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetSettingResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateSettingResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcesListOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcesListResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcePublishOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcePublishResult> | ExtensionInvokeFailure;
export interface ExtensionSdkIdentity {
    readonly extensionId: string;
    readonly contributionId: string;
}
export interface ExtensionSdkInvokeRequest {
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
}
export type ExtensionBrokerTransport = (input: ExtensionInvokeInput) => Promise<ExtensionInvokeResult>;
export type ExtensionSdkInvoke = (request: ExtensionSdkInvokeRequest) => Promise<ExtensionInvokeResult>;
export interface ExtensionStorageScopeSdk {
    readonly get: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageGetResult>>;
    readonly set: (scope: ExtensionInvokeScope, key: string, value: JsonValue) => Promise<ExtensionInvokeResult<ExtensionStorageSetResult>>;
    readonly delete: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageDeleteResult>>;
    readonly list: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStorageListResult>>;
}
export interface ExtensionPackageStorageKindSdk {
    readonly global: ExtensionStorageScopeSdk;
    readonly project: ExtensionStorageScopeSdk;
}
export interface ExtensionPackageStorageSdk {
    readonly packageState: ExtensionPackageStorageKindSdk;
    readonly packageConfig: ExtensionPackageStorageKindSdk;
}
export interface ExtensionOpenWaggleStateSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateReadResult>>;
    readonly readCurrentProject: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentProjectReadResult>>;
    readonly readCurrentSession: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentSessionReadResult>>;
    readonly readCurrentBranch: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentBranchReadResult>>;
    readonly readRecentProjects: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateRecentProjectsReadResult>>;
    readonly readModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateModelPreferencesReadResult>>;
}
export interface ExtensionOpenWaggleSettingsSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetResult>>;
    readonly getModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly updateModelPreferences: (scope: ExtensionInvokeScope, value: ExtensionModelPreferencesSettingsPatch) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly getProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly setProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string, value: string | null) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly update: (scope: ExtensionInvokeScope, settings: ExtensionSettingsUpdatePayload) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateResult>>;
}
/** What the folder dialog of `openWaggle.actions.chooseFolder` shows. */
export interface ExtensionChooseFolderInput {
    /** The title, up to 200 characters, shown as `<Extension> (<id>): <title>`. */
    readonly title?: string;
    /** The folder the dialog opens in, up to 4,096 characters. */
    readonly defaultPath?: string;
}
/** The folder the person chose. */
export interface ExtensionChosenFolder {
    readonly path: string;
}
export interface ExtensionOpenWaggleSdk {
    readonly state: ExtensionOpenWaggleStateSdk;
    readonly actions: {
        readonly selectProject: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionActionSelectProjectResult>>;
        readonly openExternal: (url: string) => Promise<void>;
        /**
         * Opens the window's folder dialog, which can make a new folder. `null` on cancel, while another
         * folder dialog is open, for input it cannot read, and under automation (no dialog opens). A
         * frame only: a `trusted.main` module has no window and gets an error.
         */
        readonly chooseFolder: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
    };
    readonly settings: ExtensionOpenWaggleSettingsSdk;
    readonly docs: {
        readonly discover: (scope: ExtensionInvokeScope, input?: ExtensionDocsDiscoverPayload) => Promise<ExtensionInvokeResult<ExtensionDocsDiscoverResult>>;
        readonly resolveTopic: (scope: ExtensionInvokeScope, input: ExtensionDocsResolveTopicPayload) => Promise<ExtensionInvokeResult<ExtensionDocsResolveTopicResult>>;
    };
    readonly resources: ExtensionOpenWaggleResourcesSdk;
}
export type ExtensionSessionInvokeScope = Extract<ExtensionInvokeScope, {
    readonly kind: 'session';
}>;
export interface ExtensionOpenWaggleResourcesSdk {
    readonly list: (scope: ExtensionSessionInvokeScope, input?: ExtensionSessionResourcesListPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcesListResult>>;
    readonly publish: (scope: ExtensionSessionInvokeScope, resource: ExtensionSessionResourcePublishPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcePublishResult>>;
}
/** @deprecated Use {@link ExtensionOpenWaggleResourcesSdk}. */
export type ExtensionOpenWaggleSessionResourcesSdk = ExtensionOpenWaggleResourcesSdk;
export interface ExtensionRuntimeContributionSdk {
    readonly registerContribution: (scope: ExtensionInvokeScope, registration: ExtensionRuntimeRegisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeRegisterContributionResult>>;
    readonly unregisterContribution: (scope: ExtensionInvokeScope, unregistration: ExtensionRuntimeUnregisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeUnregisterContributionResult>>;
}
interface ExtensionBrokerSdkCapabilities {
    readonly invoke: ExtensionSdkInvoke;
    readonly hostContext: {
        readonly getScope: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult>;
    };
    readonly storage: ExtensionPackageStorageSdk;
    readonly openWaggle: ExtensionOpenWaggleSdk;
    readonly runtime: ExtensionRuntimeContributionSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.sqlite` capability (ADR 0097). Typed
     * optional because an extension can run on a Host older than the one it was built against, and
     * the capability is opt-in: check it before use, or declare `openwaggle.sqlite` in `capabilities`
     * and read the `ExtensionCapabilityError` an older Host answers with.
     */
    readonly sqlite?: ExtensionSqliteSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.embeddings` capability (ADR 0097). Typed
     * optional for the same reason as `sqlite`: an older Host does not have it.
     */
    readonly embeddings?: ExtensionEmbeddingsSdk;
}
/** The broker SDK a frame (`context.sdk` in a federated module) gets. */
export interface ExtensionBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /** `notifyChanged` only; registering a provider is for the `trusted.main` module (ADR 0097). */
    readonly memory: ExtensionMemoryNotifierSdk;
}
/** The broker SDK a `trusted.main` module gets (`context.sdk` in `activate`). */
export interface ExtensionMainBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /**
     * Present on hosts that support extension Memory providers (ADR 0097). Typed optional because an
     * extension can run on a Host older than the one it was built against, which has no Memory
     * providers; check it before `registerProvider`. A frame's `memory` is always there, since a
     * frame is served by the Host it runs against.
     */
    readonly memory?: ExtensionMemorySdk;
}
export interface CreateOpenWaggleSdkOptions {
    readonly openExternal?: (url: string) => Promise<void>;
    readonly chooseFolder?: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
}
export {};
```

### Declarations from `dist/embeddings.d.ts`

```ts
/**
 * Opt-in Host-managed local embeddings capability (`openwaggle.embeddings`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.embeddings` in `openwaggle.extension.json` and call
 * `context.sdk.embeddings?.info()` / `embed(...)` to share OpenWaggle's local embedding model
 * instead of bundling duplicate model weights.
 */
export type ExtensionEmbeddingsUnavailableState = 'missing' | 'downloading' | 'offline' | 'failed';
export interface ExtensionEmbeddingsUnavailable {
    readonly available: false;
    readonly state: ExtensionEmbeddingsUnavailableState;
    readonly message?: string;
}
export interface ExtensionEmbeddingsAvailableInfo {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
}
export type ExtensionEmbeddingsInfo = ExtensionEmbeddingsAvailableInfo | ExtensionEmbeddingsUnavailable;
export type ExtensionEmbeddingsPurpose = 'query' | 'passage';
export interface ExtensionEmbeddingsEmbedRequest {
    readonly texts: readonly string[];
    readonly purpose: ExtensionEmbeddingsPurpose;
}
export interface ExtensionEmbeddingsAvailableResult {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
}
export type ExtensionEmbeddingsEmbedResult = ExtensionEmbeddingsAvailableResult | ExtensionEmbeddingsUnavailable;
export interface ExtensionEmbeddingsSdk {
    /** Report whether the Host local embedding model is ready or why it is currently unavailable. */
    readonly info: () => Promise<ExtensionEmbeddingsInfo>;
    /** Embed one or more strings for retrieval (`'query'`) or indexing (`'passage'`). */
    readonly embed: (request: ExtensionEmbeddingsEmbedRequest) => Promise<ExtensionEmbeddingsEmbedResult>;
}
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

### Declarations from `dist/sqlite.d.ts`

```ts
/**
 * Opt-in Host-managed SQLite capability (`openwaggle.sqlite`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.sqlite` in `openwaggle.extension.json` and call
 * `context.sdk.sqlite?.open(name)` to get an isolated database without bundling native addons.
 */
/** Scalar value accepted as a SQLite bind parameter or returned in a query row. */
export type ExtensionSqliteValue = string | number | boolean | null | Uint8Array;
/** Positional or named SQLite bind parameters. */
export type ExtensionSqliteParams = readonly ExtensionSqliteValue[] | Readonly<Record<string, ExtensionSqliteValue>>;
/** Default row shape returned by `query` and `get` when no explicit `Row` type is supplied. */
export type ExtensionSqliteRow = Readonly<Record<string, ExtensionSqliteValue>>;
export interface ExtensionSqliteStatement {
    readonly sql: string;
    readonly params?: ExtensionSqliteParams;
}
export interface ExtensionSqliteRunResult {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
}
export interface ExtensionSqliteMigration {
    /** Positive integer version applied once in ascending order per database. */
    readonly version: number;
    /** Optional human-readable migration name. */
    readonly name?: string;
    /** One or more SQL statements executed atomically for this version. */
    readonly sql: string | readonly string[];
}
export interface ExtensionSqliteMigrateResult {
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
}
export interface ExtensionSqliteDatabase {
    /** The logical database name passed to `sdk.sqlite.open(name)`. */
    readonly name: string;
    /** Run a SELECT-style query and return every matching row. */
    readonly query: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<readonly Row[]>;
    /** Run a SELECT-style query and return the first matching row, or `undefined` when empty. */
    readonly get: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<Row | undefined>;
    /** Execute one write statement (INSERT, UPDATE, DELETE, DDL). */
    readonly run: (sql: string, params?: ExtensionSqliteParams) => Promise<ExtensionSqliteRunResult>;
    /** Execute a sequence of statements inside one atomic transaction. */
    readonly transaction: (statements: readonly ExtensionSqliteStatement[]) => Promise<readonly ExtensionSqliteRunResult[]>;
    /** Apply any pending numbered schema migrations atomically in ascending version order. */
    readonly migrate: (migrations: readonly ExtensionSqliteMigration[]) => Promise<ExtensionSqliteMigrateResult>;
    /** Close this database handle and release Host resources. */
    readonly close: () => Promise<void>;
}
export interface ExtensionSqliteSdk {
    /**
     * Open or create an extension-scoped SQLite database managed by the OpenWaggle Host.
     * `name` must be a simple identifier of at most 64 characters (letters, digits, `.`, `_`, `-`,
     * starting with a letter or digit) whose part before the first dot is not a name Windows
     * reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).
     */
    readonly open: (name: string) => Promise<ExtensionSqliteDatabase>;
}
```

### Declarations from `dist/types.d.ts`

```ts
export type * from './contribution-types.js';
export type * from './core-types.js';
export type * from './embeddings.js';
export type * from './generated/host-capabilities.js';
export type * from './main-runtime.js';
export type * from './memory.js';
export type * from './openwaggle-types.js';
export type * from './registry-types.js';
export type * from './runtime-types.js';
export type * from './sqlite.js';
export type * from './storage-types.js';
export type * from './validation-types.js';
```

### Declarations from `dist/contribution-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION } from './constants.js';
import type { ExtensionContributionRegistration, ExtensionContributionUnregistration } from './generated/manifest.js';
export type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement, ExtensionInstallSource, } from './generated/manifest.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionNetworkAccessMode = ConstantValue<typeof OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE>;
export type ExtensionRuntimeRegisterContributionPayload = ExtensionContributionRegistration;
export type ExtensionRuntimeUnregisterContributionPayload = ExtensionContributionUnregistration;
```

### Declarations from `dist/constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_BROKER: {
    readonly CAPABILITY: {
        readonly HOST_CONTEXT: 'openwaggle.host.context';
        readonly STORAGE: 'openwaggle.storage';
        readonly STATE: 'openwaggle.state';
        readonly ACTIONS: 'openwaggle.actions';
        readonly SETTINGS: 'openwaggle.settings';
        readonly DOCS: 'openwaggle.docs';
        readonly RUNTIME: 'openwaggle.runtime';
        readonly RESOURCES: 'openwaggle.resources';
        readonly SQLITE: 'openwaggle.sqlite';
        readonly EMBEDDINGS: 'openwaggle.embeddings';
        /** `notifyChanged` from a frame; authorized by `contributions.memoryProviders`, not `capabilities`. */
        readonly MEMORY: 'openwaggle.memory';
    };
    readonly CAPABILITIES: readonly ("openwaggle.actions" | "openwaggle.docs" | "openwaggle.embeddings" | "openwaggle.host.context" | "openwaggle.memory" | "openwaggle.resources" | "openwaggle.runtime" | "openwaggle.settings" | "openwaggle.sqlite" | "openwaggle.state" | "openwaggle.storage")[];
    readonly CAPABILITY_METHODS: readonly [{
        readonly capability: "openwaggle.host.context";
        readonly methods: readonly ["get-scope"];
    }, {
        readonly capability: "openwaggle.storage";
        readonly methods: readonly ["get", "set", "delete", "list"];
    }, {
        readonly capability: "openwaggle.state";
        readonly methods: readonly ["get-state", "read-state"];
    }, {
        readonly capability: "openwaggle.actions";
        readonly methods: readonly ["select-project"];
    }, {
        readonly capability: "openwaggle.settings";
        readonly methods: readonly ["get-settings", "update-settings", "get-setting", "update-setting"];
    }, {
        readonly capability: "openwaggle.docs";
        readonly methods: readonly ["discover-docs", "resolve-docs-topic"];
    }, {
        readonly capability: "openwaggle.runtime";
        readonly methods: readonly ["register-contribution", "unregister-contribution"];
    }, {
        readonly capability: "openwaggle.resources";
        readonly methods: readonly ["list-resources", "publish-resource"];
    }, {
        readonly capability: "openwaggle.sqlite";
        readonly methods: readonly ["open", "query", "get", "run", "transaction", "migrate", "close"];
    }, {
        readonly capability: "openwaggle.embeddings";
        readonly methods: readonly ["info", "embed"];
    }];
    readonly METHOD: {
        readonly GET_SCOPE: 'get-scope';
        readonly GET: 'get';
        readonly SET: 'set';
        readonly DELETE: 'delete';
        readonly LIST: 'list';
        readonly GET_STATE: 'get-state';
        readonly READ_STATE: 'read-state';
        readonly SELECT_PROJECT: 'select-project';
        readonly GET_SETTINGS: 'get-settings';
        readonly UPDATE_SETTINGS: 'update-settings';
        readonly GET_SETTING: 'get-setting';
        readonly UPDATE_SETTING: 'update-setting';
        readonly DISCOVER_DOCS: 'discover-docs';
        readonly RESOLVE_DOCS_TOPIC: 'resolve-docs-topic';
        readonly REGISTER_CONTRIBUTION: 'register-contribution';
        readonly UNREGISTER_CONTRIBUTION: 'unregister-contribution';
        readonly LIST_RESOURCES: 'list-resources';
        readonly PUBLISH_RESOURCE: 'publish-resource';
        readonly OPEN: 'open';
        readonly QUERY: 'query';
        readonly RUN: 'run';
        readonly TRANSACTION: 'transaction';
        readonly MIGRATE: 'migrate';
        readonly CLOSE: 'close';
        readonly INFO: 'info';
        readonly EMBED: 'embed';
        readonly NOTIFY_CHANGED: 'notify-changed';
    };
    readonly METHODS: readonly ("close" | "delete" | "discover-docs" | "embed" | "get" | "get-scope" | "get-setting" | "get-settings" | "get-state" | "info" | "list" | "list-resources" | "migrate" | "notify-changed" | "open" | "publish-resource" | "query" | "read-state" | "register-contribution" | "resolve-docs-topic" | "run" | "select-project" | "set" | "transaction" | "unregister-contribution" | "update-setting" | "update-settings")[];
    readonly FAILURE_CODE: {
        readonly INVALID_INPUT: 'invalid-input';
        readonly INVALID_PAYLOAD: 'invalid-payload';
        readonly UNKNOWN_EXTENSION: 'unknown-extension';
        readonly DISABLED_EXTENSION: 'disabled-extension';
        readonly UNKNOWN_CONTRIBUTION: 'unknown-contribution';
        readonly UNDECLARED_CAPABILITY: 'undeclared-capability';
        readonly UNDECLARED_METHOD: 'undeclared-method';
        readonly UNDECLARED_SCOPE: 'undeclared-scope';
        readonly OUT_OF_SCOPE: 'out-of-scope';
        readonly UNSUPPORTED_CAPABILITY: 'unsupported-capability';
        readonly UNSUPPORTED_METHOD: 'unsupported-method';
        readonly HOST_ERROR: 'host-error';
        readonly TRANSPORT_FAILED: 'transport-failed';
    };
    readonly FAILURE_CODES: readonly ("disabled-extension" | "host-error" | "invalid-input" | "invalid-payload" | "out-of-scope" | "transport-failed" | "undeclared-capability" | "undeclared-method" | "undeclared-scope" | "unknown-contribution" | "unknown-extension" | "unsupported-capability" | "unsupported-method")[];
    readonly OUTCOME: {
        readonly SUCCEEDED: 'succeeded';
        readonly REJECTED: 'rejected';
    };
    readonly OUTCOMES: readonly ("rejected" | "succeeded")[];
    readonly STATE_SELECTOR: {
        readonly CURRENT_PROJECT: 'current-project';
        readonly CURRENT_SESSION: 'current-session';
        readonly CURRENT_BRANCH: 'current-branch';
        readonly RECENT_PROJECTS: 'recent-projects';
        readonly MODEL_PREFERENCES: 'model-preferences';
    };
    readonly STATE_SELECTORS: readonly ("current-branch" | "current-project" | "current-session" | "model-preferences" | "recent-projects")[];
    readonly SETTING_KEY: {
        readonly MODEL_PREFERENCES: 'model-preferences';
        readonly PROJECT_DISPLAY_NAME: 'project-display-name';
    };
    readonly SETTING_KEYS: readonly ("model-preferences" | "project-display-name")[];
};
export declare const OPENWAGGLE_EXTENSION: {
    readonly MANIFEST_FILE: 'openwaggle.extension.json';
    readonly SDK_VERSION: '0.1.0';
    readonly PROJECT_ROOT_SEGMENTS: readonly ['.openwaggle', 'extensions'];
    readonly GLOBAL_EXTENSIONS_DIR: 'extensions';
    readonly SCOPE: {
        readonly GLOBAL_KIND: 'global';
        readonly PROJECT_KIND: 'project';
        readonly GLOBAL_ID: 'global';
    };
    readonly LIMITS: {
        readonly ID_MAX_LENGTH: 96;
        readonly CONTRIBUTION_ID_MAX_LENGTH: 128;
        readonly NAME_MAX_LENGTH: 120;
        readonly DESCRIPTION_MAX_LENGTH: 2000;
        readonly RELATIVE_PATH_MAX_LENGTH: 260;
        readonly NETWORK_ORIGIN_MAX_LENGTH: 300;
        readonly RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH: 120;
        readonly BUILD_COMMAND_MAX_LENGTH: 500;
        readonly BUILD_LOG_MAX_LENGTH: 4000;
        readonly BUILD_COMMAND_TIMEOUT_MS: number;
    };
    readonly PATTERNS: {
        readonly WINDOWS_ABSOLUTE_PATH: RegExp;
        readonly ID: RegExp;
        readonly CONTRIBUTION_ID: RegExp;
        readonly SEMVER_VERSION: RegExp;
    };
    readonly PATH: {
        readonly NUL_CHARACTER: '\0';
        readonly POSIX_SEPARATOR: '/';
        readonly WINDOWS_SEPARATOR: '\\';
        readonly RELATIVE_PARENT_SEGMENT: '..';
        readonly CURRENT_DIRECTORY_SEGMENT: '.';
    };
    readonly RUNTIME_MODULE_PROTOCOL: {
        readonly MODULE_CONTEXT_SEGMENT: '__context__';
    };
    readonly CAPABILITY_SCOPES: readonly ['app', 'project', 'session', 'branch'];
    readonly CONTRIBUTION_FAMILY: {
        readonly COMMANDS: 'commands';
        readonly SLASH_COMMANDS: 'slashCommands';
        readonly ROUTES: 'routes';
        readonly SETTINGS_SECTIONS: 'settingsSections';
        readonly SIDE_PANELS: 'sidePanels';
        readonly DIALOGS: 'dialogs';
        readonly TRANSCRIPT_RENDERERS: 'transcriptRenderers';
        readonly TOOL_RENDERERS: 'toolRenderers';
        readonly CUSTOM_MESSAGE_RENDERERS: 'customMessageRenderers';
        readonly INTERACTION_RENDERERS: 'interactionRenderers';
        readonly STATUS_WIDGETS: 'statusWidgets';
        readonly SESSION_SUMMARY_SECTIONS: 'sessionSummarySections';
    };
    readonly CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands", "routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets", "sessionSummarySections"];
    readonly COMMAND_CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands"];
    readonly CONTRIBUTION_RUNTIME: {
        readonly FEDERATED_MODULE: 'federated-module';
        readonly TRUSTED_RENDERER: 'trusted-renderer';
    };
    readonly CONTRIBUTION_RUNTIMES: readonly ("federated-module" | "trusted-renderer")[];
    readonly EXECUTION_PLACEMENT: {
        readonly HOST_RENDERER: 'host-renderer';
        readonly FRAME: 'frame';
    };
    readonly EXECUTION_PLACEMENTS: readonly ("frame" | "host-renderer")[];
    readonly STORAGE: {
        readonly KIND: {
            readonly STATE: 'state';
            readonly CONFIG: 'config';
        };
        readonly KINDS: readonly ("config" | "state")[];
        readonly SCOPE: {
            readonly GLOBAL_KIND: 'global';
            readonly PROJECT_KIND: 'project';
            readonly GLOBAL_ID: 'global';
        };
        readonly SCOPE_KINDS: readonly ("global" | "project")[];
        readonly KEY_MAX_LENGTH: 160;
    };
    readonly ENTRY_CONTRIBUTION_FAMILIES: readonly ["routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly SLOT_CONTRIBUTION_FAMILIES: readonly ["settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly INSTALL_SOURCE: {
        readonly PREBUILT: 'prebuilt';
        readonly LOCAL_BUILD: 'local-build';
    };
    readonly INSTALL_SOURCES: readonly ("local-build" | "prebuilt")[];
    readonly RUNTIME_REQUIREMENT_TYPE: {
        readonly BINARY: 'binary';
        readonly COMMAND: 'command';
    };
    readonly RUNTIME_REQUIREMENT_TYPES: readonly ("binary" | "command")[];
    readonly MEMORY_PROVIDER: {
        readonly STORAGE_KIND: {
            readonly LOCAL: 'local';
            readonly CLOUD: 'cloud';
        };
        readonly STORAGE_KINDS: readonly ("cloud" | "local")[];
        readonly SCOPE: {
            readonly PERSONAL: 'personal';
            readonly PROJECT: 'project';
        };
        readonly SCOPES: readonly ("personal" | "project")[];
    };
    readonly NETWORK_ACCESS_MODE: {
        readonly BROKERED: 'brokered';
        readonly RESTRICTED: 'restricted';
        readonly DIRECT: 'direct';
    };
    readonly NETWORK_ACCESS_MODES: readonly ("brokered" | "direct" | "restricted")[];
};
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/core-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionCapabilityAuditEntry, ExtensionInvokeFailure } from './generated/broker.js';
export type { ExtensionCapabilityAuditEntry, ExtensionHostContextResult, ExtensionInvokeError, ExtensionInvokeFailure, ExtensionInvokeFailureCode, ExtensionInvokeInput, ExtensionInvokeOutcome, ExtensionInvokeScope, } from './generated/broker.js';
export type { ExtensionInvokeSuccessValue } from './generated/broker-result.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionBrokerCapability = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY>;
export type ExtensionBrokerMethod = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.METHOD>;
export type ExtensionStateSelector = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.STATE_SELECTOR>;
export type ExtensionSettingsKey = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY>;
/**
 * A broker success whose value one operation's decoder has narrowed. The default is a value not
 * decoded yet.
 */
export interface ExtensionInvokeSuccess<TValue = unknown> {
    readonly ok: true;
    readonly value: TValue;
    readonly audit: ExtensionCapabilityAuditEntry;
}
export type ExtensionInvokeResult<TValue = unknown> = ExtensionInvokeSuccess<TValue> | ExtensionInvokeFailure;
```

### Declarations from `dist/generated/broker.d.ts`

```ts
/** Why a broker call failed. */
export type ExtensionInvokeFailureCode = 'disabled-extension' | 'host-error' | 'invalid-input' | 'invalid-payload' | 'out-of-scope' | 'transport-failed' | 'undeclared-capability' | 'undeclared-method' | 'undeclared-scope' | 'unknown-contribution' | 'unknown-extension' | 'unsupported-capability' | 'unsupported-method';
/** Whether the broker ran a call or refused it. */
export type ExtensionInvokeOutcome = 'rejected' | 'succeeded';
/** Where a broker call applies: the app, a project, a session or a branch. */
export type ExtensionInvokeScope = {
    readonly kind: 'app';
} | {
    readonly kind: 'branch';
    readonly projectPath: string;
    readonly sessionId: string;
    readonly branchId: string;
} | {
    readonly kind: 'project';
    readonly projectPath: string;
} | {
    readonly kind: 'session';
    readonly projectPath: string;
    readonly sessionId: string;
};
/** One broker call as the host receives it. */
export type ExtensionInvokeInput = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
};
/** Why the broker refused or failed a call. */
export type ExtensionInvokeError = {
    readonly code: ExtensionInvokeFailureCode;
    readonly message: string;
    readonly issues?: readonly string[];
};
/** The audit record the broker keeps for every call. */
export type ExtensionCapabilityAuditEntry = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly outcome: ExtensionInvokeOutcome;
    readonly timestamp: number;
    readonly failureCode?: ExtensionInvokeFailureCode;
};
/** A broker call that failed. */
export type ExtensionInvokeFailure = {
    readonly ok: false;
    readonly error: ExtensionInvokeError;
    readonly audit?: ExtensionCapabilityAuditEntry;
};
/** The result of `hostContext.getScope`: the scope the host resolved for the contribution. */
export type ExtensionHostContextResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.host.context';
    readonly method: 'get-scope';
    readonly scope: ExtensionInvokeScope;
    readonly declaredScopes: readonly ('app' | 'branch' | 'project' | 'session')[];
};
```

### Declarations from `dist/generated/broker-result.d.ts`

```ts
import type { ExtensionHostContextResult } from './broker.js';
import type { ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicResult } from './docs.js';
import type { ExtensionEmbeddingsEmbedBrokerResult, ExtensionEmbeddingsInfoBrokerResult, ExtensionMemoryNotifyChangedBrokerResult, ExtensionSqliteCloseBrokerResult, ExtensionSqliteGetBrokerResult, ExtensionSqliteMigrateBrokerResult, ExtensionSqliteOpenBrokerResult, ExtensionSqliteQueryBrokerResult, ExtensionSqliteRunBrokerResult, ExtensionSqliteTransactionBrokerResult } from './host-capabilities.js';
import type { ExtensionActionSelectProjectResult, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult } from './openwaggle.js';
import type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './storage.js';
/** Every result value the broker returns, one per capability method. */
export type ExtensionInvokeSuccessValue = ExtensionActionSelectProjectResult | ExtensionDocsDiscoverResult | ExtensionDocsResolveTopicResult | ExtensionEmbeddingsEmbedBrokerResult | ExtensionEmbeddingsInfoBrokerResult | ExtensionHostContextResult | ExtensionMemoryNotifyChangedBrokerResult | ExtensionRuntimeRegisterContributionResult | ExtensionRuntimeUnregisterContributionResult | ExtensionSessionResourcePublishResult | ExtensionSessionResourcesListResult | ExtensionSettingsGetResult | ExtensionSettingsGetSettingResult | ExtensionSettingsUpdateResult | ExtensionSettingsUpdateSettingResult | ExtensionSqliteCloseBrokerResult | ExtensionSqliteGetBrokerResult | ExtensionSqliteMigrateBrokerResult | ExtensionSqliteOpenBrokerResult | ExtensionSqliteQueryBrokerResult | ExtensionSqliteRunBrokerResult | ExtensionSqliteTransactionBrokerResult | ExtensionStateCurrentBranchReadResult | ExtensionStateCurrentProjectReadResult | ExtensionStateCurrentSessionReadResult | ExtensionStateModelPreferencesReadResult | ExtensionStateReadResult | ExtensionStateRecentProjectsReadResult | ExtensionStorageDeleteResult | ExtensionStorageGetResult | ExtensionStorageListResult | ExtensionStorageSetResult;
```

### Declarations from `dist/generated/docs.d.ts`

```ts
export type ExtensionDocsDiscoverPayload = {
    readonly projectPaths?: readonly string[];
    readonly includeExtensions?: boolean;
};
export type ExtensionDocsResolveTopicPayload = {
    readonly topic: string;
};
export type ExtensionDocsDiscoverResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'discover-docs';
    readonly docs: ExtensionDocsDiscoveryView;
};
export type ExtensionDocsResolveTopicResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'resolve-docs-topic';
    readonly resolvedTopic: FirstPartyDocsTopicSummary | null;
};
export type ExtensionDocsDiscoveryView = {
    readonly generatedAt: string;
    readonly bundlePath: string;
    readonly firstPartyTopics: readonly FirstPartyDocsTopicSummary[];
    readonly extensionTopics: readonly {
        readonly topic: string;
        readonly localTopic: string;
        readonly title: string;
        readonly description?: string;
        readonly path: string;
        readonly aliases: readonly string[];
        readonly keywords: readonly string[];
        readonly contentHash: string | null;
        readonly provenance: {
            readonly extensionId: string;
            readonly extensionName: string | null;
            readonly extensionVersion: string | null;
            readonly scope: {
                readonly kind: 'global' | 'project';
                readonly label: string;
                readonly projectPath?: string;
            };
            readonly packagePath: string;
            readonly manifestPath: string;
            readonly path: string;
            readonly packageContentHash: string | null;
            readonly trust: 'trusted' | 'unknown' | 'untrusted';
            readonly lifecycle: 'disabled' | 'enabled' | 'unavailable';
        };
        readonly diagnostics: readonly {
            readonly severity: 'error' | 'warning';
            readonly code: string;
            readonly message: string;
            readonly path?: string;
        }[];
    }[];
    readonly diagnostics: readonly {
        readonly severity: 'error' | 'warning';
        readonly code: string;
        readonly message: string;
        readonly path?: string;
    }[];
};
export type FirstPartyDocsTopicSummary = {
    readonly topic: string;
    readonly source: 'openwaggle' | 'pi';
    readonly group: string;
    readonly title: string;
    readonly description?: string;
    readonly section?: string;
    readonly order: number;
    readonly path: string;
    readonly bundlePath: string;
    readonly sourcePath: string;
    readonly aliases: readonly string[];
    readonly keywords: readonly string[];
    readonly contentHash: string;
};
```

### Declarations from `dist/generated/host-capabilities.d.ts`

```ts
/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'open';
    readonly name: string;
};
/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'query';
    readonly rows: readonly Readonly<Record<string, Uint8Array | boolean | number | string | null>>[];
};
/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'get';
    readonly row: Readonly<Record<string, Uint8Array | boolean | number | string | null>> | null;
};
/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'run';
};
/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'transaction';
    readonly results: readonly {
        readonly changes: number;
        readonly lastInsertRowid: number | string | null;
    }[];
};
/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'migrate';
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
};
/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'close';
    readonly closed: true;
};
/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
};
/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
};
/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.memory';
    readonly method: 'notify-changed';
    readonly notified: true;
};
```

### Declarations from `dist/generated/openwaggle.d.ts`

```ts
import type { ExtensionInvokeScope } from './broker.js';
export type ExtensionModelPrefs = {
    readonly selectedModel: string;
    readonly favoriteModels: readonly string[];
    readonly enabledModels: readonly string[];
    readonly thinkingLevel: string;
};
export type ExtensionProjectView = {
    readonly projectPath: string;
    readonly displayName: string | null;
    readonly active: boolean;
};
export type ExtensionSessionView = {
    readonly sessionId: string;
    readonly title: string;
    readonly projectPath: string | null;
};
export type ExtensionBranchView = {
    readonly branchId: string;
    readonly sessionId: string;
    readonly name: string;
    readonly main: boolean;
    readonly archived: boolean;
};
export type ExtensionStateReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'get-state';
    readonly scope: ExtensionInvokeScope;
    readonly activeProjectPath: string | null;
    readonly currentProject: ExtensionProjectView | null;
    readonly currentSession: ExtensionSessionView | null;
    readonly currentBranch: ExtensionBranchView | null;
    readonly recentProjects: readonly string[];
    readonly modelPreferences: ExtensionModelPrefs;
};
export type ExtensionStateCurrentProjectReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly projectPath: string;
        readonly displayName: string | null;
        readonly active: boolean;
    } | null;
};
export type ExtensionStateCurrentSessionReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly sessionId: string;
        readonly title: string;
        readonly projectPath: string | null;
    } | null;
};
export type ExtensionStateCurrentBranchReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly branchId: string;
        readonly sessionId: string;
        readonly name: string;
        readonly main: boolean;
        readonly archived: boolean;
    } | null;
};
export type ExtensionStateRecentProjectsReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: readonly string[];
};
export type ExtensionStateModelPreferencesReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly selectedModel: string;
        readonly favoriteModels: readonly string[];
        readonly enabledModels: readonly string[];
        readonly thinkingLevel: string;
    };
};
export type ExtensionActionSelectProjectResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.actions';
    readonly method: 'select-project';
    readonly previousProjectPath: string | null;
    readonly projectPath: string;
    readonly recentProjects: readonly string[];
};
export type ExtensionSessionResourceKind = 'change-request' | 'commit' | 'file' | 'image' | 'link' | 'site' | 'tool' | 'web-search';
export type ExtensionSessionResourceRole = 'output' | 'source';
export type ExtensionSessionResourceView = {
    readonly id: string;
    readonly title: string;
    readonly kind: ExtensionSessionResourceKind;
    readonly mimeType: string | null;
    readonly available: boolean;
    readonly isSource: boolean;
    readonly isOutput: boolean;
};
export type ExtensionSessionResourcePublishPayload = {
    readonly key: string;
    readonly title: string;
    readonly kind: 'image' | 'link';
    readonly role: ExtensionSessionResourceRole;
    readonly locator: string;
};
export type ExtensionSessionResourcesListPayload = {
    readonly cursor?: string | null;
    readonly limit?: number;
};
export type ExtensionSessionResourcesListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'list-resources';
    readonly resources: readonly ExtensionSessionResourceView[];
    readonly total: number;
    readonly nextCursor: string | null;
};
export type ExtensionSessionResourcePublishResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'publish-resource';
    readonly resource: ExtensionSessionResourceView;
};
export type ExtensionSettingsView = {
    readonly modelPreferences: ExtensionModelPrefs;
    readonly projectDisplayNames: Readonly<Record<string, string>>;
};
export type ExtensionModelPreferencesSettingsPatch = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
};
export type ExtensionSettingsUpdatePayload = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
    readonly projectDisplayNames?: Readonly<Record<string, string>>;
};
export type ExtensionSettingsGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsUpdateResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsSelectedValue = {
    readonly key: 'model-preferences';
    readonly value: ExtensionModelPrefs;
} | {
    readonly key: 'project-display-name';
    readonly projectPath: string;
    readonly value: string | null;
};
export type ExtensionSettingsGetSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
export type ExtensionSettingsUpdateSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
```

### Declarations from `dist/generated/storage.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** Which package store a call uses: package state or package configuration. */
export type ExtensionStorageKind = 'config' | 'state';
/** Which storage scope a call reads or writes. */
export type ExtensionStorageScopeSelector = 'global' | 'project';
/** The storage scope a result belongs to. */
export type ExtensionStorageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type ExtensionStorageGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'get';
    readonly key: string;
    readonly value: JsonValue;
};
export type ExtensionStorageSetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'set';
    readonly key: string;
    readonly value: JsonValue;
    readonly createdAt: number;
    readonly updatedAt: number;
};
export type ExtensionStorageDeleteResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'delete';
    readonly key: string;
    readonly deleted: true;
};
export type ExtensionStorageListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'list';
    readonly keys: readonly string[];
};
export type ExtensionRuntimeRegisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'register-contribution';
    readonly registeredContributionId: string;
};
export type ExtensionRuntimeUnregisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'unregister-contribution';
    readonly unregisteredContributionId: string;
    readonly unregistered: boolean;
};
```

### Declarations from `dist/main-runtime.d.ts`

```ts
import type { ExtensionMainBrokerSdk } from './sdk-types.js';
/** Whether the extension package was installed globally or for a single project. */
export type ExtensionMainPackageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
/** Identity metadata passed to a `trusted.main` extension's `activate(context)` entrypoint. */
export interface ExtensionMainIdentity {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly packagePath: string;
    readonly scope: ExtensionMainPackageScope;
    readonly contentHash: string;
}
/** Context passed by OpenWaggle to a `trusted.main` extension module's `activate(context)`. */
export interface ExtensionMainRuntimeContext {
    readonly extension: ExtensionMainIdentity;
    readonly sdk: ExtensionMainBrokerSdk;
}
/** Cleanup callback returned by `activate(context)`, run when the extension stops or reloads. */
export type ExtensionMainCleanup = () => void | Promise<void>;
export type ExtensionMainActivateResult = undefined | ExtensionMainCleanup;
/** Entrypoint exported by a `trusted.main` extension module (`export function activate(...)`). */
export type ExtensionMainActivate = (context: ExtensionMainRuntimeContext) => ExtensionMainActivateResult | Promise<ExtensionMainActivateResult>;
/** Module shape loaded from `manifest.trusted.main`. */
export interface ExtensionMainModule {
    readonly activate: ExtensionMainActivate;
}
```

### Declarations from `dist/openwaggle-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionInvokeScope, ExtensionStateSelector } from './core-types.js';
export type { ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, } from './generated/docs.js';
export type * from './generated/openwaggle.js';
/** The result of reading one state selector; each `ExtensionState*ReadResult` narrows it. */
export interface ExtensionSelectedStateReadResult<TValue> {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STATE;
    readonly method: typeof OPENWAGGLE_EXTENSION_BROKER.METHOD.READ_STATE;
    readonly scope: ExtensionInvokeScope;
    readonly selector: ExtensionStateSelector;
    readonly value: TValue;
}
```

### Declarations from `dist/registry-types.d.ts`

```ts
import type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement } from './contribution-types.js';
import type { ExtensionSessionSummaryDisclosure, ExtensionSessionSummaryRow, ExtensionSessionSummaryState } from './generated/manifest.js';
export type ExtensionPackageScopeKind = 'global' | 'project';
export interface ExtensionPackageScopeView {
    readonly kind: ExtensionPackageScopeKind;
    readonly label: string;
    readonly projectPath?: string;
}
export interface ExtensionContributionRegistryEntry {
    readonly extensionId: string;
    readonly extensionName: string;
    readonly extensionVersion: string;
    readonly scope: ExtensionPackageScopeView;
    readonly packagePath: string;
    readonly manifestPath: string;
    readonly contentHash: string;
    readonly projectPaths: readonly string[];
    readonly sessionId?: string;
    readonly appliesToAllRequestedProjects: boolean;
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
    readonly title: string;
    readonly label: string;
    readonly category?: string;
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly declaredScopes?: readonly ExtensionCapabilityScope[];
    readonly networkOrigins?: readonly string[];
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly runtime?: ExtensionContributionRuntime;
    readonly execution?: ExtensionExecutionPlacement;
    readonly entryPath?: string;
    readonly sessionSummary?: {
        readonly placement: 'context' | 'coordination' | 'details';
        readonly disclosure?: ExtensionSessionSummaryDisclosure;
        readonly state?: ExtensionSessionSummaryState;
        readonly rows: readonly ExtensionSessionSummaryRow[];
    };
}
```

### Declarations from `dist/runtime-types.d.ts`

```ts
export type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, } from './generated/storage.js';
```

### Declarations from `dist/storage-types.d.ts`

```ts
import type { ExtensionStorageGetResult } from './generated/storage.js';
export type { ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageKind, ExtensionStorageListResult, ExtensionStorageScope, ExtensionStorageScopeSelector, ExtensionStorageSetResult, } from './generated/storage.js';
/** The fields every storage result carries. */
export type ExtensionStorageResultBase = Pick<ExtensionStorageGetResult, 'extensionId' | 'contributionId' | 'capability' | 'storageKind' | 'storageScope'>;
```

### Declarations from `dist/validation-types.d.ts`

```ts
/**
 * One reason a value failed validation. `path` is the dotted field path the host reports in its
 * diagnostics, such as `contributions.sidePanels.0.icon`, with array items by index, and
 * `(root)` for the value itself. It is empty when reading the value threw, for example from a
 * throwing getter or a Proxy.
 */
export interface ExtensionValidationIssue {
    readonly path: string;
    readonly message: string;
}
/**
 * What a `validate*` helper returns: the valid value, or every issue it found. A valid value may
 * carry `warnings`, for parts OpenWaggle ignores without failing it, such as a manifest's
 * `openUrlSchemes` entry that is not on OpenWaggle's allow list.
 */
export type ExtensionValidationResult<TValue> = {
    readonly success: true;
    readonly value: TValue;
    readonly warnings?: readonly ExtensionValidationIssue[];
} | {
    readonly success: false;
    readonly issues: readonly ExtensionValidationIssue[];
};
```

### Declarations from `dist/internal/embeddings-sdk.d.ts`

```ts
import type { ExtensionEmbeddingsSdk } from '../embeddings.js';
import type { ExtensionSdkInvoke } from '../sdk-types.js';
export declare function createExtensionEmbeddingsSdk(invoke: ExtensionSdkInvoke): ExtensionEmbeddingsSdk;
```

### Declarations from `dist/internal/memory-contract-suite.d.ts`

```ts
import type { MemoryProviderDefinition } from '../memory.js';
import { type MemoryProviderRefusedWriteCase } from './memory-contract-refusal.js';
export type { MemoryProviderRefusedWriteCase } from './memory-contract-refusal.js';
/**
 * Framework-agnostic test runner hooks. Works directly with Vitest (`{ describe, it }`),
 * `bun:test` (`{ describe, test }`), and `node:test` (`{ describe, it }`).
 */
export type MemoryProviderContractTestRunner = {
    readonly describe: (name: string, fn: () => void) => void;
    readonly test: (name: string, fn: () => void | Promise<void>) => void;
} | {
    readonly describe: (name: string, fn: () => void) => void;
    readonly it: (name: string, fn: () => void | Promise<void>) => void;
};
export interface MemoryProviderContractTestContext {
    readonly provider: MemoryProviderDefinition;
    /** Optional teardown called after each contract case finishes. */
    readonly cleanup?: () => void | Promise<void>;
}
export interface RunMemoryProviderContractTestsOptions {
    /** Suite title shown by the test runner. Defaults to `'Memory provider contract'`. */
    readonly name?: string;
    /** Test framework hooks (`describe` plus `test` or `it`). */
    readonly runner: MemoryProviderContractTestRunner;
    /** Create a fresh, isolated provider instance for each contract test case. */
    readonly createProvider: () => MemoryProviderDefinition | MemoryProviderContractTestContext | Promise<MemoryProviderDefinition | MemoryProviderContractTestContext>;
    /** Set `true` when testing a read-only provider so write-only cases are omitted cleanly. */
    readonly readOnly?: boolean;
    /** Two distinct project paths used when the provider supports the `'project'` scope. */
    readonly projectPaths?: readonly [string, string];
    /** Search query expected to match at least one seeded note on a read-only provider. */
    readonly readOnlySearchQuery?: string;
    /**
     * Writes this provider refuses, one test each: the write must reject with a
     * `MemoryProviderRefusedError` whose reason OpenWaggle can show whole, and change no note.
     */
    readonly refusedWrites?: readonly MemoryProviderRefusedWriteCase[];
}
/**
 * Registers the OpenWaggle Memory provider contract test suite against any test runner
 * (Vitest, `bun:test`, or `node:test`).
 */
export declare function runMemoryProviderContractTests(options: RunMemoryProviderContractTestsOptions): void;
```

### Declarations from `dist/internal/memory-contract-refusal.d.ts`

```ts
import type { MemoryProviderDefinition, MemoryProviderScope } from '../memory.js';
export interface MemoryProviderRefusedWriteContext {
    readonly scope: MemoryProviderScope;
    readonly signal: AbortSignal;
}
/** A write the provider refuses (`refusedWrites`). */
export interface MemoryProviderRefusedWriteCase {
    /** What is refused, for the test's name: `'a note that two pages carry'`. */
    readonly name: string;
    /** Puts the store in the state the write is refused in, before the notes are compared. */
    readonly arrange?: (provider: MemoryProviderDefinition, context: MemoryProviderRefusedWriteContext) => void | Promise<void>;
    /** The `save`, `delete` or `setLoad` call that must be refused. */
    readonly attempt: (provider: MemoryProviderDefinition, context: MemoryProviderRefusedWriteContext) => Promise<unknown>;
}
export declare function verifyRefusedWrite(provider: MemoryProviderDefinition, scope: MemoryProviderScope, refused: MemoryProviderRefusedWriteCase): Promise<void>;
```

### Declarations from `dist/internal/runtime-sdk.d.ts`

```ts
import type { ExtensionRuntimeContributionSdk, ExtensionSdkInvoke } from '../sdk-types.js';
export declare function createRuntimeContributionSdk(invoke: ExtensionSdkInvoke): ExtensionRuntimeContributionSdk;
```

### Declarations from `dist/internal/sqlite-sdk.d.ts`

```ts
import type { ExtensionSdkInvoke } from '../sdk-types.js';
import type { ExtensionSqliteSdk } from '../sqlite.js';
export declare function createExtensionSqliteSdk(invoke: ExtensionSdkInvoke): ExtensionSqliteSdk;
```

## Export `./theme`

Types: `dist/theme.d.ts`

### Declarations from `dist/theme.d.ts`

```ts
import type { CreateOpenWaggleExtensionThemeOptions, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry } from './theme-types.js';
export { OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES } from './theme-data.js';
export type { CreateOpenWaggleExtensionThemeOptions, ExtensionThemeCssVariableResolver, OpenWaggleExtensionColorScheme, OpenWaggleExtensionTheme, OpenWaggleExtensionThemeCssVariableEntry, OpenWaggleExtensionThemeCssVariables, OpenWaggleExtensionThemeTokens, OpenWaggleExtensionTypeScaleEntry, } from './theme-types.js';
export declare function createOpenWaggleExtensionTheme(options?: CreateOpenWaggleExtensionThemeOptions): OpenWaggleExtensionTheme;
export declare function extensionThemeCssVariableEntries(theme: OpenWaggleExtensionTheme): readonly OpenWaggleExtensionThemeCssVariableEntry[];
```

### Declarations from `dist/theme-types.d.ts`

```ts
export type OpenWaggleExtensionColorScheme = 'dark' | 'light' | 'high-contrast-dark' | 'high-contrast-light';
export interface OpenWaggleExtensionTypeScaleEntry {
    readonly fontSize: string;
    readonly lineHeight: string;
}
export interface OpenWaggleExtensionThemeTokens {
    readonly color: {
        readonly background: string;
        readonly surface: string;
        readonly surfaceRaised: string;
        readonly surfaceHover: string;
        readonly surfaceActive: string;
        readonly border: string;
        readonly borderStrong: string;
        readonly text: string;
        readonly textSubtle: string;
        readonly textMuted: string;
        readonly textDim: string;
        readonly accent: string;
        readonly accentDim: string;
        readonly success: string;
        readonly danger: string;
        readonly dangerText: string;
        readonly warning: string;
        readonly info: string;
        readonly infoText: string;
        readonly review: string;
        readonly plan: string;
        readonly progress: string;
        readonly neutral: string;
    };
    readonly typography: {
        readonly sansFamily: string;
        readonly monoFamily: string;
        readonly typeScale: {
            readonly xs: OpenWaggleExtensionTypeScaleEntry;
            readonly sm: OpenWaggleExtensionTypeScaleEntry;
            readonly base: OpenWaggleExtensionTypeScaleEntry;
            readonly lg: OpenWaggleExtensionTypeScaleEntry;
            readonly xl: OpenWaggleExtensionTypeScaleEntry;
            readonly twoXl: OpenWaggleExtensionTypeScaleEntry;
        };
    };
    readonly spacing: {
        readonly unit: string;
    };
    readonly radius: {
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
        readonly threeXl: string;
        readonly fourXl: string;
    };
    readonly shadow: {
        readonly twoXs: string;
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
    };
    readonly focus: {
        readonly ring: string;
        readonly shadow: string;
    };
}
export type OpenWaggleExtensionThemeCssVariables = OpenWaggleExtensionThemeTokens;
export interface OpenWaggleExtensionTheme {
    readonly colorScheme: OpenWaggleExtensionColorScheme;
    readonly tokens: OpenWaggleExtensionThemeTokens;
    readonly cssVariables: OpenWaggleExtensionThemeCssVariables;
}
export interface OpenWaggleExtensionThemeCssVariableEntry {
    readonly name: string;
    readonly value: string;
}
export type ExtensionThemeCssVariableResolver = (cssVariable: string, fallback: string) => string;
export interface CreateOpenWaggleExtensionThemeOptions {
    readonly colorScheme?: OpenWaggleExtensionColorScheme;
    readonly resolveCssVariable?: ExtensionThemeCssVariableResolver;
}
```

### Declarations from `dist/theme-data.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--ow-color-background';
        readonly surface: '--ow-color-surface';
        readonly surfaceRaised: '--ow-color-surface-raised';
        readonly surfaceHover: '--ow-color-surface-hover';
        readonly surfaceActive: '--ow-color-surface-active';
        readonly border: '--ow-color-border';
        readonly borderStrong: '--ow-color-border-strong';
        readonly text: '--ow-color-text';
        readonly textSubtle: '--ow-color-text-subtle';
        readonly textMuted: '--ow-color-text-muted';
        readonly textDim: '--ow-color-text-dim';
        readonly accent: '--ow-color-accent';
        readonly accentDim: '--ow-color-accent-dim';
        readonly success: '--ow-color-success';
        readonly danger: '--ow-color-danger';
        readonly dangerText: '--ow-color-danger-text';
        readonly warning: '--ow-color-warning';
        readonly info: '--ow-color-info';
        readonly infoText: '--ow-color-info-text';
        readonly review: '--ow-color-review';
        readonly plan: '--ow-color-plan';
        readonly progress: '--ow-color-progress';
        readonly neutral: '--ow-color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--ow-font-family-sans';
        readonly monoFamily: '--ow-font-family-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--ow-text-xs';
                readonly lineHeight: '--ow-text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--ow-text-sm';
                readonly lineHeight: '--ow-text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--ow-text-base';
                readonly lineHeight: '--ow-text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--ow-text-lg';
                readonly lineHeight: '--ow-text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--ow-text-xl';
                readonly lineHeight: '--ow-text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--ow-text-2xl';
                readonly lineHeight: '--ow-text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--ow-spacing';
    };
    readonly radius: {
        readonly xs: '--ow-radius-xs';
        readonly sm: '--ow-radius-sm';
        readonly md: '--ow-radius-md';
        readonly lg: '--ow-radius-lg';
        readonly xl: '--ow-radius-xl';
        readonly twoXl: '--ow-radius-2xl';
        readonly threeXl: '--ow-radius-3xl';
        readonly fourXl: '--ow-radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--ow-shadow-2xs';
        readonly xs: '--ow-shadow-xs';
        readonly sm: '--ow-shadow-sm';
        readonly md: '--ow-shadow-md';
        readonly lg: '--ow-shadow-lg';
        readonly xl: '--ow-shadow-xl';
        readonly twoXl: '--ow-shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--ow-focus-ring';
        readonly shadow: '--ow-focus-shadow';
    };
};
export declare const DEFAULT_EXTENSION_THEME_TOKENS: {
    readonly color: {
        readonly background: '#141719';
        readonly surface: '#1a1d22';
        readonly surfaceRaised: '#20242b';
        readonly surfaceHover: '#262b33';
        readonly surfaceActive: '#2b313a';
        readonly border: '#1e2229';
        readonly borderStrong: '#2a3240';
        readonly text: '#e7e9ee';
        readonly textSubtle: '#c9cdd6';
        readonly textMuted: '#9098a8';
        readonly textDim: '#8f98a8';
        readonly accent: '#f5a623';
        readonly accentDim: '#d18a2c';
        readonly success: '#4caf72';
        readonly danger: '#ef4444';
        readonly dangerText: '#f87171';
        readonly warning: '#f97316';
        readonly info: '#3b82f6';
        readonly infoText: '#60a5fa';
        readonly review: '#a78bfa';
        readonly plan: '#e879f9';
        readonly progress: '#7dd3fc';
        readonly neutral: '#9098a8';
    };
    readonly typography: {
        readonly sansFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"';
        readonly monoFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '0.75rem';
                readonly lineHeight: 'calc(1 / 0.75)';
            };
            readonly sm: {
                readonly fontSize: '0.875rem';
                readonly lineHeight: 'calc(1.25 / 0.875)';
            };
            readonly base: {
                readonly fontSize: '1rem';
                readonly lineHeight: 'calc(1.5 / 1)';
            };
            readonly lg: {
                readonly fontSize: '1.125rem';
                readonly lineHeight: 'calc(1.75 / 1.125)';
            };
            readonly xl: {
                readonly fontSize: '1.25rem';
                readonly lineHeight: 'calc(1.75 / 1.25)';
            };
            readonly twoXl: {
                readonly fontSize: '1.5rem';
                readonly lineHeight: 'calc(2 / 1.5)';
            };
        };
    };
    readonly spacing: {
        readonly unit: '0.25rem';
    };
    readonly radius: {
        readonly xs: '0.125rem';
        readonly sm: '0.25rem';
        readonly md: '0.375rem';
        readonly lg: '0.5rem';
        readonly xl: '0.75rem';
        readonly twoXl: '1rem';
        readonly threeXl: '1.5rem';
        readonly fourXl: '2rem';
    };
    readonly shadow: {
        readonly twoXs: '0 1px rgb(0 0 0 / 0.05)';
        readonly xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)';
        readonly sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)';
        readonly md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)';
        readonly lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)';
        readonly xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)';
        readonly twoXl: '0 25px 50px -12px rgb(0 0 0 / 0.25)';
    };
    readonly focus: {
        readonly ring: 'transparent';
        readonly shadow: 'none';
    };
};
export declare const SOURCE_EXTENSION_THEME_CSS_VARIABLES: {
    readonly color: {
        readonly background: '--color-bg';
        readonly surface: '--color-bg-secondary';
        readonly surfaceRaised: '--color-bg-tertiary';
        readonly surfaceHover: '--color-bg-hover';
        readonly surfaceActive: '--color-bg-active';
        readonly border: '--color-border';
        readonly borderStrong: '--color-border-light';
        readonly text: '--color-text-primary';
        readonly textSubtle: '--color-text-secondary';
        readonly textMuted: '--color-text-tertiary';
        readonly textDim: '--color-text-muted';
        readonly accent: '--color-accent';
        readonly accentDim: '--color-accent-dim';
        readonly success: '--color-success';
        readonly danger: '--color-error';
        readonly dangerText: '--color-error-text';
        readonly warning: '--color-warning';
        readonly info: '--color-info';
        readonly infoText: '--color-info-text';
        readonly review: '--color-review';
        readonly plan: '--color-plan';
        readonly progress: '--color-progress';
        readonly neutral: '--color-neutral';
    };
    readonly typography: {
        readonly sansFamily: '--font-sans';
        readonly monoFamily: '--font-mono';
        readonly typeScale: {
            readonly xs: {
                readonly fontSize: '--text-xs';
                readonly lineHeight: '--text-xs--line-height';
            };
            readonly sm: {
                readonly fontSize: '--text-sm';
                readonly lineHeight: '--text-sm--line-height';
            };
            readonly base: {
                readonly fontSize: '--text-base';
                readonly lineHeight: '--text-base--line-height';
            };
            readonly lg: {
                readonly fontSize: '--text-lg';
                readonly lineHeight: '--text-lg--line-height';
            };
            readonly xl: {
                readonly fontSize: '--text-xl';
                readonly lineHeight: '--text-xl--line-height';
            };
            readonly twoXl: {
                readonly fontSize: '--text-2xl';
                readonly lineHeight: '--text-2xl--line-height';
            };
        };
    };
    readonly spacing: {
        readonly unit: '--spacing';
    };
    readonly radius: {
        readonly xs: '--radius-xs';
        readonly sm: '--radius-sm';
        readonly md: '--radius-md';
        readonly lg: '--radius-lg';
        readonly xl: '--radius-xl';
        readonly twoXl: '--radius-2xl';
        readonly threeXl: '--radius-3xl';
        readonly fourXl: '--radius-4xl';
    };
    readonly shadow: {
        readonly twoXs: '--shadow-2xs';
        readonly xs: '--shadow-xs';
        readonly sm: '--shadow-sm';
        readonly md: '--shadow-md';
        readonly lg: '--shadow-lg';
        readonly xl: '--shadow-xl';
        readonly twoXl: '--shadow-2xl';
    };
    readonly focus: {
        readonly ring: '--focus-ring';
        readonly shadow: '--focus-shadow';
    };
};
export declare const EXTENSION_THEME_COLOR_KEYS: readonly ['background', 'surface', 'surfaceRaised', 'surfaceHover', 'surfaceActive', 'border', 'borderStrong', 'text', 'textSubtle', 'textMuted', 'textDim', 'accent', 'accentDim', 'success', 'danger', 'dangerText', 'warning', 'info', 'infoText', 'review', 'plan', 'progress', 'neutral'];
export declare const EXTENSION_THEME_TYPE_SCALE_KEYS: readonly ['xs', 'sm', 'base', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_TYPE_SCALE_ENTRY_KEYS: readonly ['fontSize', 'lineHeight'];
export declare const EXTENSION_THEME_SPACING_KEYS: readonly ['unit'];
export declare const EXTENSION_THEME_RADIUS_KEYS: readonly ['xs', 'sm', 'md', 'lg', 'xl', 'twoXl', 'threeXl', 'fourXl'];
export declare const EXTENSION_THEME_SHADOW_KEYS: readonly ['twoXs', 'xs', 'sm', 'md', 'lg', 'xl', 'twoXl'];
export declare const EXTENSION_THEME_FOCUS_KEYS: readonly ['ring', 'shadow'];
```

## Export `./types`

Types: `dist/types.d.ts`

### Declarations from `dist/types.d.ts`

```ts
export type * from './contribution-types.js';
export type * from './core-types.js';
export type * from './embeddings.js';
export type * from './generated/host-capabilities.js';
export type * from './main-runtime.js';
export type * from './memory.js';
export type * from './openwaggle-types.js';
export type * from './registry-types.js';
export type * from './runtime-types.js';
export type * from './sqlite.js';
export type * from './storage-types.js';
export type * from './validation-types.js';
```

### Declarations from `dist/contribution-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION } from './constants.js';
import type { ExtensionContributionRegistration, ExtensionContributionUnregistration } from './generated/manifest.js';
export type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement, ExtensionInstallSource, } from './generated/manifest.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionNetworkAccessMode = ConstantValue<typeof OPENWAGGLE_EXTENSION.NETWORK_ACCESS_MODE>;
export type ExtensionRuntimeRegisterContributionPayload = ExtensionContributionRegistration;
export type ExtensionRuntimeUnregisterContributionPayload = ExtensionContributionUnregistration;
```

### Declarations from `dist/constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_BROKER: {
    readonly CAPABILITY: {
        readonly HOST_CONTEXT: 'openwaggle.host.context';
        readonly STORAGE: 'openwaggle.storage';
        readonly STATE: 'openwaggle.state';
        readonly ACTIONS: 'openwaggle.actions';
        readonly SETTINGS: 'openwaggle.settings';
        readonly DOCS: 'openwaggle.docs';
        readonly RUNTIME: 'openwaggle.runtime';
        readonly RESOURCES: 'openwaggle.resources';
        readonly SQLITE: 'openwaggle.sqlite';
        readonly EMBEDDINGS: 'openwaggle.embeddings';
        /** `notifyChanged` from a frame; authorized by `contributions.memoryProviders`, not `capabilities`. */
        readonly MEMORY: 'openwaggle.memory';
    };
    readonly CAPABILITIES: readonly ("openwaggle.actions" | "openwaggle.docs" | "openwaggle.embeddings" | "openwaggle.host.context" | "openwaggle.memory" | "openwaggle.resources" | "openwaggle.runtime" | "openwaggle.settings" | "openwaggle.sqlite" | "openwaggle.state" | "openwaggle.storage")[];
    readonly CAPABILITY_METHODS: readonly [{
        readonly capability: "openwaggle.host.context";
        readonly methods: readonly ["get-scope"];
    }, {
        readonly capability: "openwaggle.storage";
        readonly methods: readonly ["get", "set", "delete", "list"];
    }, {
        readonly capability: "openwaggle.state";
        readonly methods: readonly ["get-state", "read-state"];
    }, {
        readonly capability: "openwaggle.actions";
        readonly methods: readonly ["select-project"];
    }, {
        readonly capability: "openwaggle.settings";
        readonly methods: readonly ["get-settings", "update-settings", "get-setting", "update-setting"];
    }, {
        readonly capability: "openwaggle.docs";
        readonly methods: readonly ["discover-docs", "resolve-docs-topic"];
    }, {
        readonly capability: "openwaggle.runtime";
        readonly methods: readonly ["register-contribution", "unregister-contribution"];
    }, {
        readonly capability: "openwaggle.resources";
        readonly methods: readonly ["list-resources", "publish-resource"];
    }, {
        readonly capability: "openwaggle.sqlite";
        readonly methods: readonly ["open", "query", "get", "run", "transaction", "migrate", "close"];
    }, {
        readonly capability: "openwaggle.embeddings";
        readonly methods: readonly ["info", "embed"];
    }];
    readonly METHOD: {
        readonly GET_SCOPE: 'get-scope';
        readonly GET: 'get';
        readonly SET: 'set';
        readonly DELETE: 'delete';
        readonly LIST: 'list';
        readonly GET_STATE: 'get-state';
        readonly READ_STATE: 'read-state';
        readonly SELECT_PROJECT: 'select-project';
        readonly GET_SETTINGS: 'get-settings';
        readonly UPDATE_SETTINGS: 'update-settings';
        readonly GET_SETTING: 'get-setting';
        readonly UPDATE_SETTING: 'update-setting';
        readonly DISCOVER_DOCS: 'discover-docs';
        readonly RESOLVE_DOCS_TOPIC: 'resolve-docs-topic';
        readonly REGISTER_CONTRIBUTION: 'register-contribution';
        readonly UNREGISTER_CONTRIBUTION: 'unregister-contribution';
        readonly LIST_RESOURCES: 'list-resources';
        readonly PUBLISH_RESOURCE: 'publish-resource';
        readonly OPEN: 'open';
        readonly QUERY: 'query';
        readonly RUN: 'run';
        readonly TRANSACTION: 'transaction';
        readonly MIGRATE: 'migrate';
        readonly CLOSE: 'close';
        readonly INFO: 'info';
        readonly EMBED: 'embed';
        readonly NOTIFY_CHANGED: 'notify-changed';
    };
    readonly METHODS: readonly ("close" | "delete" | "discover-docs" | "embed" | "get" | "get-scope" | "get-setting" | "get-settings" | "get-state" | "info" | "list" | "list-resources" | "migrate" | "notify-changed" | "open" | "publish-resource" | "query" | "read-state" | "register-contribution" | "resolve-docs-topic" | "run" | "select-project" | "set" | "transaction" | "unregister-contribution" | "update-setting" | "update-settings")[];
    readonly FAILURE_CODE: {
        readonly INVALID_INPUT: 'invalid-input';
        readonly INVALID_PAYLOAD: 'invalid-payload';
        readonly UNKNOWN_EXTENSION: 'unknown-extension';
        readonly DISABLED_EXTENSION: 'disabled-extension';
        readonly UNKNOWN_CONTRIBUTION: 'unknown-contribution';
        readonly UNDECLARED_CAPABILITY: 'undeclared-capability';
        readonly UNDECLARED_METHOD: 'undeclared-method';
        readonly UNDECLARED_SCOPE: 'undeclared-scope';
        readonly OUT_OF_SCOPE: 'out-of-scope';
        readonly UNSUPPORTED_CAPABILITY: 'unsupported-capability';
        readonly UNSUPPORTED_METHOD: 'unsupported-method';
        readonly HOST_ERROR: 'host-error';
        readonly TRANSPORT_FAILED: 'transport-failed';
    };
    readonly FAILURE_CODES: readonly ("disabled-extension" | "host-error" | "invalid-input" | "invalid-payload" | "out-of-scope" | "transport-failed" | "undeclared-capability" | "undeclared-method" | "undeclared-scope" | "unknown-contribution" | "unknown-extension" | "unsupported-capability" | "unsupported-method")[];
    readonly OUTCOME: {
        readonly SUCCEEDED: 'succeeded';
        readonly REJECTED: 'rejected';
    };
    readonly OUTCOMES: readonly ("rejected" | "succeeded")[];
    readonly STATE_SELECTOR: {
        readonly CURRENT_PROJECT: 'current-project';
        readonly CURRENT_SESSION: 'current-session';
        readonly CURRENT_BRANCH: 'current-branch';
        readonly RECENT_PROJECTS: 'recent-projects';
        readonly MODEL_PREFERENCES: 'model-preferences';
    };
    readonly STATE_SELECTORS: readonly ("current-branch" | "current-project" | "current-session" | "model-preferences" | "recent-projects")[];
    readonly SETTING_KEY: {
        readonly MODEL_PREFERENCES: 'model-preferences';
        readonly PROJECT_DISPLAY_NAME: 'project-display-name';
    };
    readonly SETTING_KEYS: readonly ("model-preferences" | "project-display-name")[];
};
export declare const OPENWAGGLE_EXTENSION: {
    readonly MANIFEST_FILE: 'openwaggle.extension.json';
    readonly SDK_VERSION: '0.1.0';
    readonly PROJECT_ROOT_SEGMENTS: readonly ['.openwaggle', 'extensions'];
    readonly GLOBAL_EXTENSIONS_DIR: 'extensions';
    readonly SCOPE: {
        readonly GLOBAL_KIND: 'global';
        readonly PROJECT_KIND: 'project';
        readonly GLOBAL_ID: 'global';
    };
    readonly LIMITS: {
        readonly ID_MAX_LENGTH: 96;
        readonly CONTRIBUTION_ID_MAX_LENGTH: 128;
        readonly NAME_MAX_LENGTH: 120;
        readonly DESCRIPTION_MAX_LENGTH: 2000;
        readonly RELATIVE_PATH_MAX_LENGTH: 260;
        readonly NETWORK_ORIGIN_MAX_LENGTH: 300;
        readonly RUNTIME_REQUIREMENT_BINARY_MAX_LENGTH: 120;
        readonly BUILD_COMMAND_MAX_LENGTH: 500;
        readonly BUILD_LOG_MAX_LENGTH: 4000;
        readonly BUILD_COMMAND_TIMEOUT_MS: number;
    };
    readonly PATTERNS: {
        readonly WINDOWS_ABSOLUTE_PATH: RegExp;
        readonly ID: RegExp;
        readonly CONTRIBUTION_ID: RegExp;
        readonly SEMVER_VERSION: RegExp;
    };
    readonly PATH: {
        readonly NUL_CHARACTER: '\0';
        readonly POSIX_SEPARATOR: '/';
        readonly WINDOWS_SEPARATOR: '\\';
        readonly RELATIVE_PARENT_SEGMENT: '..';
        readonly CURRENT_DIRECTORY_SEGMENT: '.';
    };
    readonly RUNTIME_MODULE_PROTOCOL: {
        readonly MODULE_CONTEXT_SEGMENT: '__context__';
    };
    readonly CAPABILITY_SCOPES: readonly ['app', 'project', 'session', 'branch'];
    readonly CONTRIBUTION_FAMILY: {
        readonly COMMANDS: 'commands';
        readonly SLASH_COMMANDS: 'slashCommands';
        readonly ROUTES: 'routes';
        readonly SETTINGS_SECTIONS: 'settingsSections';
        readonly SIDE_PANELS: 'sidePanels';
        readonly DIALOGS: 'dialogs';
        readonly TRANSCRIPT_RENDERERS: 'transcriptRenderers';
        readonly TOOL_RENDERERS: 'toolRenderers';
        readonly CUSTOM_MESSAGE_RENDERERS: 'customMessageRenderers';
        readonly INTERACTION_RENDERERS: 'interactionRenderers';
        readonly STATUS_WIDGETS: 'statusWidgets';
        readonly SESSION_SUMMARY_SECTIONS: 'sessionSummarySections';
    };
    readonly CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands", "routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets", "sessionSummarySections"];
    readonly COMMAND_CONTRIBUTION_FAMILIES: readonly ["commands", "slashCommands"];
    readonly CONTRIBUTION_RUNTIME: {
        readonly FEDERATED_MODULE: 'federated-module';
        readonly TRUSTED_RENDERER: 'trusted-renderer';
    };
    readonly CONTRIBUTION_RUNTIMES: readonly ("federated-module" | "trusted-renderer")[];
    readonly EXECUTION_PLACEMENT: {
        readonly HOST_RENDERER: 'host-renderer';
        readonly FRAME: 'frame';
    };
    readonly EXECUTION_PLACEMENTS: readonly ("frame" | "host-renderer")[];
    readonly STORAGE: {
        readonly KIND: {
            readonly STATE: 'state';
            readonly CONFIG: 'config';
        };
        readonly KINDS: readonly ("config" | "state")[];
        readonly SCOPE: {
            readonly GLOBAL_KIND: 'global';
            readonly PROJECT_KIND: 'project';
            readonly GLOBAL_ID: 'global';
        };
        readonly SCOPE_KINDS: readonly ("global" | "project")[];
        readonly KEY_MAX_LENGTH: 160;
    };
    readonly ENTRY_CONTRIBUTION_FAMILIES: readonly ["routes", "settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly SLOT_CONTRIBUTION_FAMILIES: readonly ["settingsSections", "sidePanels", "dialogs", "transcriptRenderers", "toolRenderers", "customMessageRenderers", "interactionRenderers", "statusWidgets"];
    readonly INSTALL_SOURCE: {
        readonly PREBUILT: 'prebuilt';
        readonly LOCAL_BUILD: 'local-build';
    };
    readonly INSTALL_SOURCES: readonly ("local-build" | "prebuilt")[];
    readonly RUNTIME_REQUIREMENT_TYPE: {
        readonly BINARY: 'binary';
        readonly COMMAND: 'command';
    };
    readonly RUNTIME_REQUIREMENT_TYPES: readonly ("binary" | "command")[];
    readonly MEMORY_PROVIDER: {
        readonly STORAGE_KIND: {
            readonly LOCAL: 'local';
            readonly CLOUD: 'cloud';
        };
        readonly STORAGE_KINDS: readonly ("cloud" | "local")[];
        readonly SCOPE: {
            readonly PERSONAL: 'personal';
            readonly PROJECT: 'project';
        };
        readonly SCOPES: readonly ("personal" | "project")[];
    };
    readonly NETWORK_ACCESS_MODE: {
        readonly BROKERED: 'brokered';
        readonly RESTRICTED: 'restricted';
        readonly DIRECT: 'direct';
    };
    readonly NETWORK_ACCESS_MODES: readonly ("brokered" | "direct" | "restricted")[];
};
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/core-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionCapabilityAuditEntry, ExtensionInvokeFailure } from './generated/broker.js';
export type { ExtensionCapabilityAuditEntry, ExtensionHostContextResult, ExtensionInvokeError, ExtensionInvokeFailure, ExtensionInvokeFailureCode, ExtensionInvokeInput, ExtensionInvokeOutcome, ExtensionInvokeScope, } from './generated/broker.js';
export type { ExtensionInvokeSuccessValue } from './generated/broker-result.js';
type ConstantValue<TObject> = TObject[keyof TObject];
export type ExtensionBrokerCapability = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY>;
export type ExtensionBrokerMethod = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.METHOD>;
export type ExtensionStateSelector = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.STATE_SELECTOR>;
export type ExtensionSettingsKey = ConstantValue<typeof OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY>;
/**
 * A broker success whose value one operation's decoder has narrowed. The default is a value not
 * decoded yet.
 */
export interface ExtensionInvokeSuccess<TValue = unknown> {
    readonly ok: true;
    readonly value: TValue;
    readonly audit: ExtensionCapabilityAuditEntry;
}
export type ExtensionInvokeResult<TValue = unknown> = ExtensionInvokeSuccess<TValue> | ExtensionInvokeFailure;
```

### Declarations from `dist/generated/broker.d.ts`

```ts
/** Why a broker call failed. */
export type ExtensionInvokeFailureCode = 'disabled-extension' | 'host-error' | 'invalid-input' | 'invalid-payload' | 'out-of-scope' | 'transport-failed' | 'undeclared-capability' | 'undeclared-method' | 'undeclared-scope' | 'unknown-contribution' | 'unknown-extension' | 'unsupported-capability' | 'unsupported-method';
/** Whether the broker ran a call or refused it. */
export type ExtensionInvokeOutcome = 'rejected' | 'succeeded';
/** Where a broker call applies: the app, a project, a session or a branch. */
export type ExtensionInvokeScope = {
    readonly kind: 'app';
} | {
    readonly kind: 'branch';
    readonly projectPath: string;
    readonly sessionId: string;
    readonly branchId: string;
} | {
    readonly kind: 'project';
    readonly projectPath: string;
} | {
    readonly kind: 'session';
    readonly projectPath: string;
    readonly sessionId: string;
};
/** One broker call as the host receives it. */
export type ExtensionInvokeInput = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
};
/** Why the broker refused or failed a call. */
export type ExtensionInvokeError = {
    readonly code: ExtensionInvokeFailureCode;
    readonly message: string;
    readonly issues?: readonly string[];
};
/** The audit record the broker keeps for every call. */
export type ExtensionCapabilityAuditEntry = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly outcome: ExtensionInvokeOutcome;
    readonly timestamp: number;
    readonly failureCode?: ExtensionInvokeFailureCode;
};
/** A broker call that failed. */
export type ExtensionInvokeFailure = {
    readonly ok: false;
    readonly error: ExtensionInvokeError;
    readonly audit?: ExtensionCapabilityAuditEntry;
};
/** The result of `hostContext.getScope`: the scope the host resolved for the contribution. */
export type ExtensionHostContextResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.host.context';
    readonly method: 'get-scope';
    readonly scope: ExtensionInvokeScope;
    readonly declaredScopes: readonly ('app' | 'branch' | 'project' | 'session')[];
};
```

### Declarations from `dist/generated/broker-result.d.ts`

```ts
import type { ExtensionHostContextResult } from './broker.js';
import type { ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicResult } from './docs.js';
import type { ExtensionEmbeddingsEmbedBrokerResult, ExtensionEmbeddingsInfoBrokerResult, ExtensionMemoryNotifyChangedBrokerResult, ExtensionSqliteCloseBrokerResult, ExtensionSqliteGetBrokerResult, ExtensionSqliteMigrateBrokerResult, ExtensionSqliteOpenBrokerResult, ExtensionSqliteQueryBrokerResult, ExtensionSqliteRunBrokerResult, ExtensionSqliteTransactionBrokerResult } from './host-capabilities.js';
import type { ExtensionActionSelectProjectResult, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult } from './openwaggle.js';
import type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './storage.js';
/** Every result value the broker returns, one per capability method. */
export type ExtensionInvokeSuccessValue = ExtensionActionSelectProjectResult | ExtensionDocsDiscoverResult | ExtensionDocsResolveTopicResult | ExtensionEmbeddingsEmbedBrokerResult | ExtensionEmbeddingsInfoBrokerResult | ExtensionHostContextResult | ExtensionMemoryNotifyChangedBrokerResult | ExtensionRuntimeRegisterContributionResult | ExtensionRuntimeUnregisterContributionResult | ExtensionSessionResourcePublishResult | ExtensionSessionResourcesListResult | ExtensionSettingsGetResult | ExtensionSettingsGetSettingResult | ExtensionSettingsUpdateResult | ExtensionSettingsUpdateSettingResult | ExtensionSqliteCloseBrokerResult | ExtensionSqliteGetBrokerResult | ExtensionSqliteMigrateBrokerResult | ExtensionSqliteOpenBrokerResult | ExtensionSqliteQueryBrokerResult | ExtensionSqliteRunBrokerResult | ExtensionSqliteTransactionBrokerResult | ExtensionStateCurrentBranchReadResult | ExtensionStateCurrentProjectReadResult | ExtensionStateCurrentSessionReadResult | ExtensionStateModelPreferencesReadResult | ExtensionStateReadResult | ExtensionStateRecentProjectsReadResult | ExtensionStorageDeleteResult | ExtensionStorageGetResult | ExtensionStorageListResult | ExtensionStorageSetResult;
```

### Declarations from `dist/generated/docs.d.ts`

```ts
export type ExtensionDocsDiscoverPayload = {
    readonly projectPaths?: readonly string[];
    readonly includeExtensions?: boolean;
};
export type ExtensionDocsResolveTopicPayload = {
    readonly topic: string;
};
export type ExtensionDocsDiscoverResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'discover-docs';
    readonly docs: ExtensionDocsDiscoveryView;
};
export type ExtensionDocsResolveTopicResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.docs';
    readonly method: 'resolve-docs-topic';
    readonly resolvedTopic: FirstPartyDocsTopicSummary | null;
};
export type ExtensionDocsDiscoveryView = {
    readonly generatedAt: string;
    readonly bundlePath: string;
    readonly firstPartyTopics: readonly FirstPartyDocsTopicSummary[];
    readonly extensionTopics: readonly {
        readonly topic: string;
        readonly localTopic: string;
        readonly title: string;
        readonly description?: string;
        readonly path: string;
        readonly aliases: readonly string[];
        readonly keywords: readonly string[];
        readonly contentHash: string | null;
        readonly provenance: {
            readonly extensionId: string;
            readonly extensionName: string | null;
            readonly extensionVersion: string | null;
            readonly scope: {
                readonly kind: 'global' | 'project';
                readonly label: string;
                readonly projectPath?: string;
            };
            readonly packagePath: string;
            readonly manifestPath: string;
            readonly path: string;
            readonly packageContentHash: string | null;
            readonly trust: 'trusted' | 'unknown' | 'untrusted';
            readonly lifecycle: 'disabled' | 'enabled' | 'unavailable';
        };
        readonly diagnostics: readonly {
            readonly severity: 'error' | 'warning';
            readonly code: string;
            readonly message: string;
            readonly path?: string;
        }[];
    }[];
    readonly diagnostics: readonly {
        readonly severity: 'error' | 'warning';
        readonly code: string;
        readonly message: string;
        readonly path?: string;
    }[];
};
export type FirstPartyDocsTopicSummary = {
    readonly topic: string;
    readonly source: 'openwaggle' | 'pi';
    readonly group: string;
    readonly title: string;
    readonly description?: string;
    readonly section?: string;
    readonly order: number;
    readonly path: string;
    readonly bundlePath: string;
    readonly sourcePath: string;
    readonly aliases: readonly string[];
    readonly keywords: readonly string[];
    readonly contentHash: string;
};
```

### Declarations from `dist/generated/host-capabilities.d.ts`

```ts
/** Broker result for `openwaggle.sqlite` `open`. */
export type ExtensionSqliteOpenBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'open';
    readonly name: string;
};
/** Broker result for `openwaggle.sqlite` `query`. */
export type ExtensionSqliteQueryBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'query';
    readonly rows: readonly Readonly<Record<string, Uint8Array | boolean | number | string | null>>[];
};
/** Broker result for `openwaggle.sqlite` `get`. */
export type ExtensionSqliteGetBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'get';
    readonly row: Readonly<Record<string, Uint8Array | boolean | number | string | null>> | null;
};
/** Broker result for `openwaggle.sqlite` `run`. */
export type ExtensionSqliteRunBrokerResult = {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'run';
};
/** Broker result for `openwaggle.sqlite` `transaction`. */
export type ExtensionSqliteTransactionBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'transaction';
    readonly results: readonly {
        readonly changes: number;
        readonly lastInsertRowid: number | string | null;
    }[];
};
/** Broker result for `openwaggle.sqlite` `migrate`. */
export type ExtensionSqliteMigrateBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'migrate';
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
};
/** Broker result for `openwaggle.sqlite` `close`. */
export type ExtensionSqliteCloseBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.sqlite';
    readonly databaseId: string;
    readonly method: 'close';
    readonly closed: true;
};
/** Broker result for `openwaggle.embeddings` `info`. */
export type ExtensionEmbeddingsInfoBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'info';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
};
/** Broker result for `openwaggle.embeddings` `embed`. */
export type ExtensionEmbeddingsEmbedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: false;
    readonly state: 'downloading' | 'failed' | 'missing' | 'offline';
    readonly message?: string;
} | {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.embeddings';
    readonly method: 'embed';
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
};
/** Broker result for `openwaggle.memory` `notify-changed`. */
export type ExtensionMemoryNotifyChangedBrokerResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.memory';
    readonly method: 'notify-changed';
    readonly notified: true;
};
```

### Declarations from `dist/generated/openwaggle.d.ts`

```ts
import type { ExtensionInvokeScope } from './broker.js';
export type ExtensionModelPrefs = {
    readonly selectedModel: string;
    readonly favoriteModels: readonly string[];
    readonly enabledModels: readonly string[];
    readonly thinkingLevel: string;
};
export type ExtensionProjectView = {
    readonly projectPath: string;
    readonly displayName: string | null;
    readonly active: boolean;
};
export type ExtensionSessionView = {
    readonly sessionId: string;
    readonly title: string;
    readonly projectPath: string | null;
};
export type ExtensionBranchView = {
    readonly branchId: string;
    readonly sessionId: string;
    readonly name: string;
    readonly main: boolean;
    readonly archived: boolean;
};
export type ExtensionStateReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'get-state';
    readonly scope: ExtensionInvokeScope;
    readonly activeProjectPath: string | null;
    readonly currentProject: ExtensionProjectView | null;
    readonly currentSession: ExtensionSessionView | null;
    readonly currentBranch: ExtensionBranchView | null;
    readonly recentProjects: readonly string[];
    readonly modelPreferences: ExtensionModelPrefs;
};
export type ExtensionStateCurrentProjectReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly projectPath: string;
        readonly displayName: string | null;
        readonly active: boolean;
    } | null;
};
export type ExtensionStateCurrentSessionReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly sessionId: string;
        readonly title: string;
        readonly projectPath: string | null;
    } | null;
};
export type ExtensionStateCurrentBranchReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly branchId: string;
        readonly sessionId: string;
        readonly name: string;
        readonly main: boolean;
        readonly archived: boolean;
    } | null;
};
export type ExtensionStateRecentProjectsReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: readonly string[];
};
export type ExtensionStateModelPreferencesReadResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.state';
    readonly method: 'read-state';
    readonly scope: ExtensionInvokeScope;
    readonly selector: 'current-branch' | 'current-project' | 'current-session' | 'model-preferences' | 'recent-projects';
    readonly value: {
        readonly selectedModel: string;
        readonly favoriteModels: readonly string[];
        readonly enabledModels: readonly string[];
        readonly thinkingLevel: string;
    };
};
export type ExtensionActionSelectProjectResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.actions';
    readonly method: 'select-project';
    readonly previousProjectPath: string | null;
    readonly projectPath: string;
    readonly recentProjects: readonly string[];
};
export type ExtensionSessionResourceKind = 'change-request' | 'commit' | 'file' | 'image' | 'link' | 'site' | 'tool' | 'web-search';
export type ExtensionSessionResourceRole = 'output' | 'source';
export type ExtensionSessionResourceView = {
    readonly id: string;
    readonly title: string;
    readonly kind: ExtensionSessionResourceKind;
    readonly mimeType: string | null;
    readonly available: boolean;
    readonly isSource: boolean;
    readonly isOutput: boolean;
};
export type ExtensionSessionResourcePublishPayload = {
    readonly key: string;
    readonly title: string;
    readonly kind: 'image' | 'link';
    readonly role: ExtensionSessionResourceRole;
    readonly locator: string;
};
export type ExtensionSessionResourcesListPayload = {
    readonly cursor?: string | null;
    readonly limit?: number;
};
export type ExtensionSessionResourcesListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'list-resources';
    readonly resources: readonly ExtensionSessionResourceView[];
    readonly total: number;
    readonly nextCursor: string | null;
};
export type ExtensionSessionResourcePublishResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.resources';
    readonly sessionId: string;
    readonly method: 'publish-resource';
    readonly resource: ExtensionSessionResourceView;
};
export type ExtensionSettingsView = {
    readonly modelPreferences: ExtensionModelPrefs;
    readonly projectDisplayNames: Readonly<Record<string, string>>;
};
export type ExtensionModelPreferencesSettingsPatch = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
};
export type ExtensionSettingsUpdatePayload = {
    readonly selectedModel?: string;
    readonly favoriteModels?: readonly string[];
    readonly enabledModels?: readonly string[];
    /** Accepted for SDK compatibility and ignored: extensions cannot change the thinking level. */
    readonly thinkingLevel?: string;
    readonly projectDisplayNames?: Readonly<Record<string, string>>;
};
export type ExtensionSettingsGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsUpdateResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-settings';
    readonly settings: ExtensionSettingsView;
};
export type ExtensionSettingsSelectedValue = {
    readonly key: 'model-preferences';
    readonly value: ExtensionModelPrefs;
} | {
    readonly key: 'project-display-name';
    readonly projectPath: string;
    readonly value: string | null;
};
export type ExtensionSettingsGetSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'get-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
export type ExtensionSettingsUpdateSettingResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.settings';
    readonly method: 'update-setting';
    readonly setting: ExtensionSettingsSelectedValue;
};
```

### Declarations from `dist/generated/storage.d.ts`

```ts
import type { JsonValue } from '../json.js';
/** Which package store a call uses: package state or package configuration. */
export type ExtensionStorageKind = 'config' | 'state';
/** Which storage scope a call reads or writes. */
export type ExtensionStorageScopeSelector = 'global' | 'project';
/** The storage scope a result belongs to. */
export type ExtensionStorageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type ExtensionStorageGetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'get';
    readonly key: string;
    readonly value: JsonValue;
};
export type ExtensionStorageSetResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'set';
    readonly key: string;
    readonly value: JsonValue;
    readonly createdAt: number;
    readonly updatedAt: number;
};
export type ExtensionStorageDeleteResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'delete';
    readonly key: string;
    readonly deleted: true;
};
export type ExtensionStorageListResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.storage';
    readonly storageKind: ExtensionStorageKind;
    readonly storageScope: ExtensionStorageScope;
    readonly method: 'list';
    readonly keys: readonly string[];
};
export type ExtensionRuntimeRegisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'register-contribution';
    readonly registeredContributionId: string;
};
export type ExtensionRuntimeUnregisterContributionResult = {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: 'openwaggle.runtime';
    readonly family: 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly method: 'unregister-contribution';
    readonly unregisteredContributionId: string;
    readonly unregistered: boolean;
};
```

### Declarations from `dist/json.d.ts`

```ts
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
    [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];
```

### Declarations from `dist/embeddings.d.ts`

```ts
/**
 * Opt-in Host-managed local embeddings capability (`openwaggle.embeddings`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.embeddings` in `openwaggle.extension.json` and call
 * `context.sdk.embeddings?.info()` / `embed(...)` to share OpenWaggle's local embedding model
 * instead of bundling duplicate model weights.
 */
export type ExtensionEmbeddingsUnavailableState = 'missing' | 'downloading' | 'offline' | 'failed';
export interface ExtensionEmbeddingsUnavailable {
    readonly available: false;
    readonly state: ExtensionEmbeddingsUnavailableState;
    readonly message?: string;
}
export interface ExtensionEmbeddingsAvailableInfo {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
}
export type ExtensionEmbeddingsInfo = ExtensionEmbeddingsAvailableInfo | ExtensionEmbeddingsUnavailable;
export type ExtensionEmbeddingsPurpose = 'query' | 'passage';
export interface ExtensionEmbeddingsEmbedRequest {
    readonly texts: readonly string[];
    readonly purpose: ExtensionEmbeddingsPurpose;
}
export interface ExtensionEmbeddingsAvailableResult {
    readonly available: true;
    readonly modelId: string;
    readonly dimensions: number;
    readonly vectors: readonly (readonly number[])[];
}
export type ExtensionEmbeddingsEmbedResult = ExtensionEmbeddingsAvailableResult | ExtensionEmbeddingsUnavailable;
export interface ExtensionEmbeddingsSdk {
    /** Report whether the Host local embedding model is ready or why it is currently unavailable. */
    readonly info: () => Promise<ExtensionEmbeddingsInfo>;
    /** Embed one or more strings for retrieval (`'query'`) or indexing (`'passage'`). */
    readonly embed: (request: ExtensionEmbeddingsEmbedRequest) => Promise<ExtensionEmbeddingsEmbedResult>;
}
```

### Declarations from `dist/main-runtime.d.ts`

```ts
import type { ExtensionMainBrokerSdk } from './sdk-types.js';
/** Whether the extension package was installed globally or for a single project. */
export type ExtensionMainPackageScope = {
    readonly kind: 'global';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
/** Identity metadata passed to a `trusted.main` extension's `activate(context)` entrypoint. */
export interface ExtensionMainIdentity {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly packagePath: string;
    readonly scope: ExtensionMainPackageScope;
    readonly contentHash: string;
}
/** Context passed by OpenWaggle to a `trusted.main` extension module's `activate(context)`. */
export interface ExtensionMainRuntimeContext {
    readonly extension: ExtensionMainIdentity;
    readonly sdk: ExtensionMainBrokerSdk;
}
/** Cleanup callback returned by `activate(context)`, run when the extension stops or reloads. */
export type ExtensionMainCleanup = () => void | Promise<void>;
export type ExtensionMainActivateResult = undefined | ExtensionMainCleanup;
/** Entrypoint exported by a `trusted.main` extension module (`export function activate(...)`). */
export type ExtensionMainActivate = (context: ExtensionMainRuntimeContext) => ExtensionMainActivateResult | Promise<ExtensionMainActivateResult>;
/** Module shape loaded from `manifest.trusted.main`. */
export interface ExtensionMainModule {
    readonly activate: ExtensionMainActivate;
}
```

### Declarations from `dist/sdk-types.d.ts`

```ts
import type { ExtensionEmbeddingsSdk } from './embeddings.js';
import type { JsonValue } from './json.js';
import type { ExtensionMemoryNotifierSdk, ExtensionMemorySdk } from './memory.js';
import type { ExtensionSqliteSdk } from './sqlite.js';
import type { ExtensionActionSelectProjectResult, ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, ExtensionInvokeFailure, ExtensionInvokeInput, ExtensionInvokeResult, ExtensionInvokeScope, ExtensionInvokeSuccess, ExtensionModelPreferencesSettingsPatch, ExtensionRuntimeRegisterContributionPayload, ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionPayload, ExtensionRuntimeUnregisterContributionResult, ExtensionSessionResourcePublishPayload, ExtensionSessionResourcePublishResult, ExtensionSessionResourcesListPayload, ExtensionSessionResourcesListResult, ExtensionSettingsGetResult, ExtensionSettingsGetSettingResult, ExtensionSettingsUpdatePayload, ExtensionSettingsUpdateResult, ExtensionSettingsUpdateSettingResult, ExtensionStateCurrentBranchReadResult, ExtensionStateCurrentProjectReadResult, ExtensionStateCurrentSessionReadResult, ExtensionStateModelPreferencesReadResult, ExtensionStateReadResult, ExtensionStateRecentProjectsReadResult, ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageListResult, ExtensionStorageSetResult } from './types.js';
export type ExtensionOperationSuccess<TValue> = ExtensionInvokeSuccess<TValue>;
export type ExtensionStorageGetOperationResult = ExtensionOperationSuccess<ExtensionStorageGetResult> | ExtensionInvokeFailure;
export type ExtensionStorageSetOperationResult = ExtensionOperationSuccess<ExtensionStorageSetResult> | ExtensionInvokeFailure;
export type ExtensionStorageDeleteOperationResult = ExtensionOperationSuccess<ExtensionStorageDeleteResult> | ExtensionInvokeFailure;
export type ExtensionStorageListOperationResult = ExtensionOperationSuccess<ExtensionStorageListResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeRegisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeRegisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionRuntimeUnregisterContributionOperationResult = ExtensionOperationSuccess<ExtensionRuntimeUnregisterContributionResult> | ExtensionInvokeFailure;
export type ExtensionStateReadOperationResult = ExtensionOperationSuccess<ExtensionStateReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentProjectReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentProjectReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentSessionReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentSessionReadResult> | ExtensionInvokeFailure;
export type ExtensionStateCurrentBranchReadOperationResult = ExtensionOperationSuccess<ExtensionStateCurrentBranchReadResult> | ExtensionInvokeFailure;
export type ExtensionStateRecentProjectsReadOperationResult = ExtensionOperationSuccess<ExtensionStateRecentProjectsReadResult> | ExtensionInvokeFailure;
export type ExtensionStateModelPreferencesReadOperationResult = ExtensionOperationSuccess<ExtensionStateModelPreferencesReadResult> | ExtensionInvokeFailure;
export type ExtensionSelectProjectOperationResult = ExtensionOperationSuccess<ExtensionActionSelectProjectResult> | ExtensionInvokeFailure;
export type ExtensionDocsDiscoverOperationResult = ExtensionOperationSuccess<ExtensionDocsDiscoverResult> | ExtensionInvokeFailure;
export type ExtensionDocsResolveTopicOperationResult = ExtensionOperationSuccess<ExtensionDocsResolveTopicResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetResult> | ExtensionInvokeFailure;
export type ExtensionSettingsGetSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsGetSettingResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateResult> | ExtensionInvokeFailure;
export type ExtensionSettingsUpdateSettingOperationResult = ExtensionOperationSuccess<ExtensionSettingsUpdateSettingResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcesListOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcesListResult> | ExtensionInvokeFailure;
export type ExtensionSessionResourcePublishOperationResult = ExtensionOperationSuccess<ExtensionSessionResourcePublishResult> | ExtensionInvokeFailure;
export interface ExtensionSdkIdentity {
    readonly extensionId: string;
    readonly contributionId: string;
}
export interface ExtensionSdkInvokeRequest {
    readonly capability: string;
    readonly method: string;
    readonly scope: ExtensionInvokeScope;
    readonly payload?: unknown;
}
export type ExtensionBrokerTransport = (input: ExtensionInvokeInput) => Promise<ExtensionInvokeResult>;
export type ExtensionSdkInvoke = (request: ExtensionSdkInvokeRequest) => Promise<ExtensionInvokeResult>;
export interface ExtensionStorageScopeSdk {
    readonly get: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageGetResult>>;
    readonly set: (scope: ExtensionInvokeScope, key: string, value: JsonValue) => Promise<ExtensionInvokeResult<ExtensionStorageSetResult>>;
    readonly delete: (scope: ExtensionInvokeScope, key: string) => Promise<ExtensionInvokeResult<ExtensionStorageDeleteResult>>;
    readonly list: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStorageListResult>>;
}
export interface ExtensionPackageStorageKindSdk {
    readonly global: ExtensionStorageScopeSdk;
    readonly project: ExtensionStorageScopeSdk;
}
export interface ExtensionPackageStorageSdk {
    readonly packageState: ExtensionPackageStorageKindSdk;
    readonly packageConfig: ExtensionPackageStorageKindSdk;
}
export interface ExtensionOpenWaggleStateSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateReadResult>>;
    readonly readCurrentProject: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentProjectReadResult>>;
    readonly readCurrentSession: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentSessionReadResult>>;
    readonly readCurrentBranch: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateCurrentBranchReadResult>>;
    readonly readRecentProjects: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateRecentProjectsReadResult>>;
    readonly readModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionStateModelPreferencesReadResult>>;
}
export interface ExtensionOpenWaggleSettingsSdk {
    readonly get: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetResult>>;
    readonly getModelPreferences: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly updateModelPreferences: (scope: ExtensionInvokeScope, value: ExtensionModelPreferencesSettingsPatch) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly getProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionSettingsGetSettingResult>>;
    readonly setProjectDisplayName: (scope: ExtensionInvokeScope, projectPath: string, value: string | null) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateSettingResult>>;
    readonly update: (scope: ExtensionInvokeScope, settings: ExtensionSettingsUpdatePayload) => Promise<ExtensionInvokeResult<ExtensionSettingsUpdateResult>>;
}
/** What the folder dialog of `openWaggle.actions.chooseFolder` shows. */
export interface ExtensionChooseFolderInput {
    /** The title, up to 200 characters, shown as `<Extension> (<id>): <title>`. */
    readonly title?: string;
    /** The folder the dialog opens in, up to 4,096 characters. */
    readonly defaultPath?: string;
}
/** The folder the person chose. */
export interface ExtensionChosenFolder {
    readonly path: string;
}
export interface ExtensionOpenWaggleSdk {
    readonly state: ExtensionOpenWaggleStateSdk;
    readonly actions: {
        readonly selectProject: (scope: ExtensionInvokeScope, projectPath: string) => Promise<ExtensionInvokeResult<ExtensionActionSelectProjectResult>>;
        readonly openExternal: (url: string) => Promise<void>;
        /**
         * Opens the window's folder dialog, which can make a new folder. `null` on cancel, while another
         * folder dialog is open, for input it cannot read, and under automation (no dialog opens). A
         * frame only: a `trusted.main` module has no window and gets an error.
         */
        readonly chooseFolder: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
    };
    readonly settings: ExtensionOpenWaggleSettingsSdk;
    readonly docs: {
        readonly discover: (scope: ExtensionInvokeScope, input?: ExtensionDocsDiscoverPayload) => Promise<ExtensionInvokeResult<ExtensionDocsDiscoverResult>>;
        readonly resolveTopic: (scope: ExtensionInvokeScope, input: ExtensionDocsResolveTopicPayload) => Promise<ExtensionInvokeResult<ExtensionDocsResolveTopicResult>>;
    };
    readonly resources: ExtensionOpenWaggleResourcesSdk;
}
export type ExtensionSessionInvokeScope = Extract<ExtensionInvokeScope, {
    readonly kind: 'session';
}>;
export interface ExtensionOpenWaggleResourcesSdk {
    readonly list: (scope: ExtensionSessionInvokeScope, input?: ExtensionSessionResourcesListPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcesListResult>>;
    readonly publish: (scope: ExtensionSessionInvokeScope, resource: ExtensionSessionResourcePublishPayload) => Promise<ExtensionInvokeResult<ExtensionSessionResourcePublishResult>>;
}
/** @deprecated Use {@link ExtensionOpenWaggleResourcesSdk}. */
export type ExtensionOpenWaggleSessionResourcesSdk = ExtensionOpenWaggleResourcesSdk;
export interface ExtensionRuntimeContributionSdk {
    readonly registerContribution: (scope: ExtensionInvokeScope, registration: ExtensionRuntimeRegisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeRegisterContributionResult>>;
    readonly unregisterContribution: (scope: ExtensionInvokeScope, unregistration: ExtensionRuntimeUnregisterContributionPayload) => Promise<ExtensionInvokeResult<ExtensionRuntimeUnregisterContributionResult>>;
}
interface ExtensionBrokerSdkCapabilities {
    readonly invoke: ExtensionSdkInvoke;
    readonly hostContext: {
        readonly getScope: (scope: ExtensionInvokeScope) => Promise<ExtensionInvokeResult>;
    };
    readonly storage: ExtensionPackageStorageSdk;
    readonly openWaggle: ExtensionOpenWaggleSdk;
    readonly runtime: ExtensionRuntimeContributionSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.sqlite` capability (ADR 0097). Typed
     * optional because an extension can run on a Host older than the one it was built against, and
     * the capability is opt-in: check it before use, or declare `openwaggle.sqlite` in `capabilities`
     * and read the `ExtensionCapabilityError` an older Host answers with.
     */
    readonly sqlite?: ExtensionSqliteSdk;
    /**
     * Present when the host supports the opt-in `openwaggle.embeddings` capability (ADR 0097). Typed
     * optional for the same reason as `sqlite`: an older Host does not have it.
     */
    readonly embeddings?: ExtensionEmbeddingsSdk;
}
/** The broker SDK a frame (`context.sdk` in a federated module) gets. */
export interface ExtensionBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /** `notifyChanged` only; registering a provider is for the `trusted.main` module (ADR 0097). */
    readonly memory: ExtensionMemoryNotifierSdk;
}
/** The broker SDK a `trusted.main` module gets (`context.sdk` in `activate`). */
export interface ExtensionMainBrokerSdk extends ExtensionBrokerSdkCapabilities {
    /**
     * Present on hosts that support extension Memory providers (ADR 0097). Typed optional because an
     * extension can run on a Host older than the one it was built against, which has no Memory
     * providers; check it before `registerProvider`. A frame's `memory` is always there, since a
     * frame is served by the Host it runs against.
     */
    readonly memory?: ExtensionMemorySdk;
}
export interface CreateOpenWaggleSdkOptions {
    readonly openExternal?: (url: string) => Promise<void>;
    readonly chooseFolder?: (input?: ExtensionChooseFolderInput) => Promise<ExtensionChosenFolder | null>;
}
export {};
```

### Declarations from `dist/memory.d.ts`

```ts
/**
 * Memory provider contract for OpenWaggle extensions (ADR 0097).
 *
 * Extensions register Memory providers dynamically at run time from their `trusted.main` module
 * through `context.sdk.memory.registerProvider(...)`, and may also declare static metadata under
 * `contributions.memoryProviders` in `openwaggle.extension.json`. All operations use plain async
 * TypeScript functions with no Effect dependency.
 */
export type MemoryProviderStorageKind = 'local' | 'cloud';
export type MemoryProviderScopeKind = 'personal' | 'project';
export type MemoryProviderScope = {
    readonly kind: 'personal';
} | {
    readonly kind: 'project';
    readonly projectPath: string;
};
export type MemoryNoteLoadKind = 'always' | 'on-demand';
export type MemoryNoteAuthor = 'agent' | 'user';
export type MemoryNoteExpiryFilter = 'current' | 'expired' | 'all';
/**
 * A Note returned by a Memory provider. Only `id` and `text` are required; OpenWaggle fills
 * sensible defaults for omitted fields (such as `load: 'on-demand'`).
 */
export interface MemoryProviderReadNote {
    /** Provider-owned non-empty string identifier for this note. */
    readonly id: string;
    /** One-line note text shown to the agent and in the Memory page. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or only on search. Defaults to `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note, when known. */
    readonly sourceSessionId?: string;
    /** External source label (for example an imported file or vault path). */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt?: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt?: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy?: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
    /** Marks an individual note as read-only even when served by a read-write provider. */
    readonly readOnly?: true;
    /** Optional provider folder or grouping label shown in the Memory page. */
    readonly folder?: string;
    /**
     * Optional link that opens the source note: an `https:` link opens in the user's browser. A link
     * with a scheme the manifest declares in `openUrlSchemes` (`obsidian://open?vault=…&file=…`)
     * opens in the app that handles it, once the user allows that scheme for this extension. Any
     * other scheme is dropped, and the note shows no link.
     */
    readonly openUrl?: string;
}
/** A Note passed by OpenWaggle when saving to a read-write Memory provider. */
export interface MemoryProviderWriteNote {
    /** Note ID chosen by OpenWaggle, or an existing provider ID when updating a note in place. */
    readonly id: string;
    /** One-line note text. */
    readonly text: string;
    /** Longer supporting details for the note. */
    readonly details?: string;
    /** Whether the note always loads at Session start or is searched on demand. */
    readonly load: MemoryNoteLoadKind;
    /** Epoch milliseconds when this note stops applying. */
    readonly expiresAt?: number;
    /** The OpenWaggle Session ID that saved this note; omitted for notes written in Settings. */
    readonly sourceSessionId?: string;
    /** External source label preserved across imports or migrations. */
    readonly importedFrom?: string;
    /** Epoch milliseconds when the note was created. */
    readonly createdAt: number;
    /** Epoch milliseconds when the note was last updated. */
    readonly updatedAt: number;
    /** Who wrote the note's current text: the agent or the user. */
    readonly generatedBy: MemoryNoteAuthor;
    /** Epoch milliseconds when the user confirmed this note. */
    readonly confirmedByUserAt?: number;
}
export interface MemoryProviderListNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Filter by load kind; omitted lists both `'always'` and `'on-demand'`. */
    readonly load?: MemoryNoteLoadKind;
    /** Filter by expiry; defaults to `'current'` (excludes expired notes). */
    readonly expiry?: MemoryNoteExpiryFilter;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderListNotesResult {
    readonly notes: readonly MemoryProviderReadNote[];
}
export interface MemoryProviderSearchNotesRequest {
    readonly scope: MemoryProviderScope;
    /** Search words, already scrubbed of secrets by OpenWaggle. */
    readonly query: string;
    /** Maximum number of results to return. */
    readonly limit?: number;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSearchResult {
    readonly note: MemoryProviderReadNote;
    /** Provider-specific relevance score (higher is more relevant). */
    readonly score?: number;
    /** Optional matching excerpt or passage for long documents such as vault notes. */
    readonly passage?: string;
}
export interface MemoryProviderSearchNotesResult {
    readonly results: readonly MemoryProviderSearchResult[];
}
export interface MemoryProviderSaveNoteRequest {
    readonly scope: MemoryProviderScope;
    /** Added when its ID is new; full replace when the scope already holds a note with that ID. */
    readonly note: MemoryProviderWriteNote;
    /** Note IDs this save replaces or merges, removed in the same operation. */
    readonly replaces?: readonly string[];
    /** Previous scope when moving a note between scopes (for example Project to Personal). */
    readonly movedFrom?: MemoryProviderScope;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderSaveNoteResult {
    readonly note: MemoryProviderReadNote;
    /** The IDs from `replaces` that existed in the scope and were removed. */
    readonly replaced: readonly string[];
}
export interface MemoryProviderDeleteNotesRequest {
    readonly scope: MemoryProviderScope;
    readonly ids: readonly string[];
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderDeleteNotesResult {
    /** The IDs from `ids` that existed in the scope and were removed. */
    readonly deleted: readonly string[];
}
export interface MemoryProviderListBySourceSessionRequest {
    readonly sourceSessionId: string;
    /** Optional scope filter; omitted searches every scope the provider holds. */
    readonly scope?: MemoryProviderScope;
    /** Aborted when the host timeout expires or the operation is cancelled. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export interface MemoryProviderScopedNote {
    readonly scope: MemoryProviderScope;
    readonly note: MemoryProviderReadNote;
}
export interface MemoryProviderListBySourceSessionResult {
    readonly notes: readonly MemoryProviderScopedNote[];
}
export interface MemoryProviderSetLoadRequest {
    readonly scope: MemoryProviderScope;
    readonly id: string;
    readonly load: MemoryNoteLoadKind;
    /** Aborted when the operation is cancelled or times out. Always set by OpenWaggle. */
    readonly signal: AbortSignal;
}
export type MemoryProviderStatus = {
    readonly state: 'ready';
} | {
    readonly state: 'needs-setup';
    readonly message: string;
} | {
    readonly state: 'unavailable';
    readonly message: string;
};
export interface MemoryProviderBaseDefinition {
    /** Stable provider ID within the extension; matches `contributions.memoryProviders[].id` if declared. */
    readonly id: string;
    /** Display name shown in Settings > Memory and provider badges. */
    readonly name: string;
    /** Short description shown in Settings > Memory. */
    readonly description?: string;
    /** Whether the provider stores notes locally or in a cloud service. */
    readonly storageKind: MemoryProviderStorageKind;
    /** Memory scopes supported by this provider (`'personal'`, `'project'`, or both). */
    readonly scopes: readonly MemoryProviderScopeKind[];
    /** Optional settings section contribution ID from this extension to link from Settings > Memory. */
    readonly settingsSectionId?: string;
    /** List notes in a scope. */
    readonly list: (request: MemoryProviderListNotesRequest) => Promise<MemoryProviderListNotesResult>;
    /** Search notes in a scope, best match first, leaving out expired notes. */
    readonly search: (request: MemoryProviderSearchNotesRequest) => Promise<MemoryProviderSearchNotesResult>;
    /**
     * Optional: list notes saved from a specific Session. When omitted, OpenWaggle falls back to
     * scanning `list` across active scopes.
     */
    readonly listBySourceSession?: (request: MemoryProviderListBySourceSessionRequest) => Promise<MemoryProviderListBySourceSessionResult>;
    /**
     * Optional: pin or unpin a note. When omitted, read-only or not, OpenWaggle stores pins
     * host-side and never rewrites the note through `save` to pin it. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user reads.
     */
    readonly setLoad?: (request: MemoryProviderSetLoadRequest) => Promise<void>;
    /**
     * Optional: report whether the provider is ready, needs setup, or is unavailable. When omitted,
     * OpenWaggle treats the provider as ready until an operation fails.
     */
    readonly getStatus?: () => Promise<MemoryProviderStatus>;
}
export interface ReadOnlyMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly: true;
    readonly save?: never;
    readonly delete?: never;
}
export interface ReadWriteMemoryProviderDefinition extends MemoryProviderBaseDefinition {
    readonly readOnly?: false;
    /**
     * Add a note, or full-replace an existing note with the same ID, and atomically remove `replaces`.
     * Throw a `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly save: (request: MemoryProviderSaveNoteRequest) => Promise<MemoryProviderSaveNoteResult>;
    /**
     * Delete notes by ID from a scope. Missing IDs are omitted from `deleted`. Throw a
     * `MemoryProviderRefusedError` to refuse with a reason the user and the agent read.
     */
    readonly delete: (request: MemoryProviderDeleteNotesRequest) => Promise<MemoryProviderDeleteNotesResult>;
}
export type MemoryProviderDefinition = ReadOnlyMemoryProviderDefinition | ReadWriteMemoryProviderDefinition;
/** Runtime Memory namespace passed on `context.sdk.memory` to `trusted.main` extensions. */
export interface ExtensionMemorySdk {
    /**
     * Register a Memory provider for this extension. Returns an unsubscribe function; calling it
     * (or deactivating the extension) unregisters the provider.
     */
    readonly registerProvider: (definition: MemoryProviderDefinition) => () => void;
    /**
     * Tell OpenWaggle that notes changed outside a tool call (for example from a file watcher), so
     * Settings > Memory reads its providers and notes again. An open Session sees the new notes at
     * its next Run or search; the notes loaded at its start do not change. Omit `providerId` to
     * notify for every provider registered by this extension.
     */
    readonly notifyChanged: (providerId?: string) => void;
}
/**
 * `context.sdk.memory` in a frame (a settings section, side panel or any other contribution that
 * runs in the window). A frame cannot register a provider, but it can tell OpenWaggle that notes
 * changed, for example after a settings action edited them.
 */
export interface ExtensionMemoryNotifierSdk {
    /**
     * Tell OpenWaggle that this extension's notes changed, so active views and open Sessions can
     * refresh. Omit `providerId` to notify for every provider this extension registered. It reaches
     * only this extension's own providers, so no other extension's `providerId` can be named.
     *
     * Allowed for any extension whose manifest declares `contributions.memoryProviders`, with no
     * `capabilities` entry. For any other extension it throws `ExtensionCapabilityError` with the
     * code `undeclared-capability`. Resolves once the Host has accepted the call; a provider that
     * is not running yet is skipped.
     */
    readonly notifyChanged: (providerId?: string) => Promise<void>;
}
/**
 * Returns a Memory provider definition unchanged, preserving its exact read-only or read-write
 * type and checking its shape at compile time.
 */
export declare function defineMemoryProvider<const TProvider extends MemoryProviderDefinition>(provider: TProvider): TProvider;
```

### Declarations from `dist/sqlite.d.ts`

```ts
/**
 * Opt-in Host-managed SQLite capability (`openwaggle.sqlite`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.sqlite` in `openwaggle.extension.json` and call
 * `context.sdk.sqlite?.open(name)` to get an isolated database without bundling native addons.
 */
/** Scalar value accepted as a SQLite bind parameter or returned in a query row. */
export type ExtensionSqliteValue = string | number | boolean | null | Uint8Array;
/** Positional or named SQLite bind parameters. */
export type ExtensionSqliteParams = readonly ExtensionSqliteValue[] | Readonly<Record<string, ExtensionSqliteValue>>;
/** Default row shape returned by `query` and `get` when no explicit `Row` type is supplied. */
export type ExtensionSqliteRow = Readonly<Record<string, ExtensionSqliteValue>>;
export interface ExtensionSqliteStatement {
    readonly sql: string;
    readonly params?: ExtensionSqliteParams;
}
export interface ExtensionSqliteRunResult {
    readonly changes: number;
    readonly lastInsertRowid: number | string | null;
}
export interface ExtensionSqliteMigration {
    /** Positive integer version applied once in ascending order per database. */
    readonly version: number;
    /** Optional human-readable migration name. */
    readonly name?: string;
    /** One or more SQL statements executed atomically for this version. */
    readonly sql: string | readonly string[];
}
export interface ExtensionSqliteMigrateResult {
    readonly currentVersion: number;
    readonly appliedVersions: readonly number[];
}
export interface ExtensionSqliteDatabase {
    /** The logical database name passed to `sdk.sqlite.open(name)`. */
    readonly name: string;
    /** Run a SELECT-style query and return every matching row. */
    readonly query: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<readonly Row[]>;
    /** Run a SELECT-style query and return the first matching row, or `undefined` when empty. */
    readonly get: <Row = ExtensionSqliteRow>(sql: string, params?: ExtensionSqliteParams) => Promise<Row | undefined>;
    /** Execute one write statement (INSERT, UPDATE, DELETE, DDL). */
    readonly run: (sql: string, params?: ExtensionSqliteParams) => Promise<ExtensionSqliteRunResult>;
    /** Execute a sequence of statements inside one atomic transaction. */
    readonly transaction: (statements: readonly ExtensionSqliteStatement[]) => Promise<readonly ExtensionSqliteRunResult[]>;
    /** Apply any pending numbered schema migrations atomically in ascending version order. */
    readonly migrate: (migrations: readonly ExtensionSqliteMigration[]) => Promise<ExtensionSqliteMigrateResult>;
    /** Close this database handle and release Host resources. */
    readonly close: () => Promise<void>;
}
export interface ExtensionSqliteSdk {
    /**
     * Open or create an extension-scoped SQLite database managed by the OpenWaggle Host.
     * `name` must be a simple identifier of at most 64 characters (letters, digits, `.`, `_`, `-`,
     * starting with a letter or digit) whose part before the first dot is not a name Windows
     * reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).
     */
    readonly open: (name: string) => Promise<ExtensionSqliteDatabase>;
}
```

### Declarations from `dist/openwaggle-types.d.ts`

```ts
import type { OPENWAGGLE_EXTENSION_BROKER } from './constants.js';
import type { ExtensionInvokeScope, ExtensionStateSelector } from './core-types.js';
export type { ExtensionDocsDiscoverPayload, ExtensionDocsDiscoverResult, ExtensionDocsResolveTopicPayload, ExtensionDocsResolveTopicResult, } from './generated/docs.js';
export type * from './generated/openwaggle.js';
/** The result of reading one state selector; each `ExtensionState*ReadResult` narrows it. */
export interface ExtensionSelectedStateReadResult<TValue> {
    readonly extensionId: string;
    readonly contributionId: string;
    readonly capability: typeof OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.STATE;
    readonly method: typeof OPENWAGGLE_EXTENSION_BROKER.METHOD.READ_STATE;
    readonly scope: ExtensionInvokeScope;
    readonly selector: ExtensionStateSelector;
    readonly value: TValue;
}
```

### Declarations from `dist/registry-types.d.ts`

```ts
import type { ExtensionCapabilityScope, ExtensionContributionFamily, ExtensionContributionMatchView, ExtensionContributionRuntime, ExtensionContributionTargetView, ExtensionExecutionPlacement } from './contribution-types.js';
import type { ExtensionSessionSummaryDisclosure, ExtensionSessionSummaryRow, ExtensionSessionSummaryState } from './generated/manifest.js';
export type ExtensionPackageScopeKind = 'global' | 'project';
export interface ExtensionPackageScopeView {
    readonly kind: ExtensionPackageScopeKind;
    readonly label: string;
    readonly projectPath?: string;
}
export interface ExtensionContributionRegistryEntry {
    readonly extensionId: string;
    readonly extensionName: string;
    readonly extensionVersion: string;
    readonly scope: ExtensionPackageScopeView;
    readonly packagePath: string;
    readonly manifestPath: string;
    readonly contentHash: string;
    readonly projectPaths: readonly string[];
    readonly sessionId?: string;
    readonly appliesToAllRequestedProjects: boolean;
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
    readonly title: string;
    readonly label: string;
    readonly category?: string;
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly declaredScopes?: readonly ExtensionCapabilityScope[];
    readonly networkOrigins?: readonly string[];
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly runtime?: ExtensionContributionRuntime;
    readonly execution?: ExtensionExecutionPlacement;
    readonly entryPath?: string;
    readonly sessionSummary?: {
        readonly placement: 'context' | 'coordination' | 'details';
        readonly disclosure?: ExtensionSessionSummaryDisclosure;
        readonly state?: ExtensionSessionSummaryState;
        readonly rows: readonly ExtensionSessionSummaryRow[];
    };
}
```

### Declarations from `dist/runtime-types.d.ts`

```ts
export type { ExtensionRuntimeRegisterContributionResult, ExtensionRuntimeUnregisterContributionResult, } from './generated/storage.js';
```

### Declarations from `dist/storage-types.d.ts`

```ts
import type { ExtensionStorageGetResult } from './generated/storage.js';
export type { ExtensionStorageDeleteResult, ExtensionStorageGetResult, ExtensionStorageKind, ExtensionStorageListResult, ExtensionStorageScope, ExtensionStorageScopeSelector, ExtensionStorageSetResult, } from './generated/storage.js';
/** The fields every storage result carries. */
export type ExtensionStorageResultBase = Pick<ExtensionStorageGetResult, 'extensionId' | 'contributionId' | 'capability' | 'storageKind' | 'storageScope'>;
```

### Declarations from `dist/validation-types.d.ts`

```ts
/**
 * One reason a value failed validation. `path` is the dotted field path the host reports in its
 * diagnostics, such as `contributions.sidePanels.0.icon`, with array items by index, and
 * `(root)` for the value itself. It is empty when reading the value threw, for example from a
 * throwing getter or a Proxy.
 */
export interface ExtensionValidationIssue {
    readonly path: string;
    readonly message: string;
}
/**
 * What a `validate*` helper returns: the valid value, or every issue it found. A valid value may
 * carry `warnings`, for parts OpenWaggle ignores without failing it, such as a manifest's
 * `openUrlSchemes` entry that is not on OpenWaggle's allow list.
 */
export type ExtensionValidationResult<TValue> = {
    readonly success: true;
    readonly value: TValue;
    readonly warnings?: readonly ExtensionValidationIssue[];
} | {
    readonly success: false;
    readonly issues: readonly ExtensionValidationIssue[];
};
```

## Export `./ui`

Types: `dist/ui.d.ts`

### Declarations from `dist/ui.d.ts`

```ts
export type { OpenWaggleExtensionUiButtonVariant, OpenWaggleExtensionUiTone, } from './ui-constants.js';
export { OPENWAGGLE_EXTENSION_UI_ATTRIBUTES, OPENWAGGLE_EXTENSION_UI_CLASS_NAMES, } from './ui-constants.js';
export type OpenWaggleExtensionClassNamePart = string | false | null | undefined;
export declare function openWaggleExtensionClassName(...parts: readonly OpenWaggleExtensionClassNamePart[]): string;
export type { CreateOpenWaggleExtensionUiStylesheetOptions } from './ui-stylesheet.js';
export { createOpenWaggleExtensionUiStylesheet, extensionThemeCssVariableDeclarations, } from './ui-stylesheet.js';
```

### Declarations from `dist/ui-constants.d.ts`

```ts
export declare const OPENWAGGLE_EXTENSION_UI_CLASS_NAMES: {
    readonly root: 'ow-extension-root';
    readonly panel: 'ow-extension-panel';
    readonly stack: 'ow-extension-stack';
    readonly row: 'ow-extension-row';
    readonly heading: 'ow-extension-heading';
    readonly text: 'ow-extension-text';
    readonly muted: 'ow-extension-muted';
    readonly divider: 'ow-extension-divider';
    readonly button: 'ow-extension-button';
    readonly input: 'ow-extension-input';
    readonly textarea: 'ow-extension-textarea';
    readonly select: 'ow-extension-select';
    readonly checkbox: 'ow-extension-checkbox';
    readonly badge: 'ow-extension-badge';
    readonly field: 'ow-extension-field';
    readonly alert: 'ow-extension-alert';
    readonly syntaxBlock: 'ow-syntax-block';
    readonly syntaxLineNumber: 'ow-syntax-line-number';
};
export declare const OPENWAGGLE_EXTENSION_UI_ATTRIBUTES: {
    readonly tone: 'data-ow-tone';
    readonly variant: 'data-ow-variant';
};
export type OpenWaggleExtensionUiTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
export type OpenWaggleExtensionUiButtonVariant = 'primary' | 'secondary' | 'ghost';
```

### Declarations from `dist/ui-stylesheet.d.ts`

```ts
import type { OpenWaggleExtensionTheme } from './theme-types.js';
export interface CreateOpenWaggleExtensionUiStylesheetOptions {
    readonly theme?: OpenWaggleExtensionTheme;
    readonly scopeSelector?: string;
    readonly includeThemeVariables?: boolean;
}
export declare function extensionThemeCssVariableDeclarations(theme?: OpenWaggleExtensionTheme): string;
export declare function createOpenWaggleExtensionUiStylesheet(options?: CreateOpenWaggleExtensionUiStylesheetOptions): string;
```

### Declarations from `dist/theme-types.d.ts`

```ts
export type OpenWaggleExtensionColorScheme = 'dark' | 'light' | 'high-contrast-dark' | 'high-contrast-light';
export interface OpenWaggleExtensionTypeScaleEntry {
    readonly fontSize: string;
    readonly lineHeight: string;
}
export interface OpenWaggleExtensionThemeTokens {
    readonly color: {
        readonly background: string;
        readonly surface: string;
        readonly surfaceRaised: string;
        readonly surfaceHover: string;
        readonly surfaceActive: string;
        readonly border: string;
        readonly borderStrong: string;
        readonly text: string;
        readonly textSubtle: string;
        readonly textMuted: string;
        readonly textDim: string;
        readonly accent: string;
        readonly accentDim: string;
        readonly success: string;
        readonly danger: string;
        readonly dangerText: string;
        readonly warning: string;
        readonly info: string;
        readonly infoText: string;
        readonly review: string;
        readonly plan: string;
        readonly progress: string;
        readonly neutral: string;
    };
    readonly typography: {
        readonly sansFamily: string;
        readonly monoFamily: string;
        readonly typeScale: {
            readonly xs: OpenWaggleExtensionTypeScaleEntry;
            readonly sm: OpenWaggleExtensionTypeScaleEntry;
            readonly base: OpenWaggleExtensionTypeScaleEntry;
            readonly lg: OpenWaggleExtensionTypeScaleEntry;
            readonly xl: OpenWaggleExtensionTypeScaleEntry;
            readonly twoXl: OpenWaggleExtensionTypeScaleEntry;
        };
    };
    readonly spacing: {
        readonly unit: string;
    };
    readonly radius: {
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
        readonly threeXl: string;
        readonly fourXl: string;
    };
    readonly shadow: {
        readonly twoXs: string;
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
    };
    readonly focus: {
        readonly ring: string;
        readonly shadow: string;
    };
}
export type OpenWaggleExtensionThemeCssVariables = OpenWaggleExtensionThemeTokens;
export interface OpenWaggleExtensionTheme {
    readonly colorScheme: OpenWaggleExtensionColorScheme;
    readonly tokens: OpenWaggleExtensionThemeTokens;
    readonly cssVariables: OpenWaggleExtensionThemeCssVariables;
}
export interface OpenWaggleExtensionThemeCssVariableEntry {
    readonly name: string;
    readonly value: string;
}
export type ExtensionThemeCssVariableResolver = (cssVariable: string, fallback: string) => string;
export interface CreateOpenWaggleExtensionThemeOptions {
    readonly colorScheme?: OpenWaggleExtensionColorScheme;
    readonly resolveCssVariable?: ExtensionThemeCssVariableResolver;
}
```

## Export `./validation`

Types: `dist/validation.d.ts`

### Declarations from `dist/validation.d.ts`

```ts
import type { ExtensionCapabilityDeclaration, OpenWaggleExtensionManifest } from './generated/manifest.js';
import type { OpenWaggleExtensionTheme } from './theme-types.js';
import type { ExtensionValidationResult } from './validation-types.js';
export type { ExtensionValidationIssue, ExtensionValidationResult } from './validation-types.js';
/**
 * Checks an `openwaggle.extension.json` manifest the way OpenWaggle does when it loads one. An
 * `openUrlSchemes` entry OpenWaggle does not open leaves the manifest valid, with a warning.
 */
export declare const validateExtensionManifest: (value: unknown) => ExtensionValidationResult<OpenWaggleExtensionManifest>;
/**
 * Checks one entry of a manifest's `capabilities`: its shape, and for a built-in broker capability
 * that it declares at least one method and only methods the broker supports.
 */
export declare const validateBrokerCapabilityDeclaration: (value: unknown) => ExtensionValidationResult<ExtensionCapabilityDeclaration>;
/**
 * Checks a theme object: its colour scheme, and that `tokens` and `cssVariables` hold exactly the
 * token groups and keys of the current theme contract. The theme itself may carry more fields,
 * which `value` leaves out.
 */
export declare const validateOpenWaggleExtensionTheme: (value: unknown) => ExtensionValidationResult<OpenWaggleExtensionTheme>;
```

### Declarations from `dist/generated/manifest.d.ts`

```ts
/** The scopes a broker capability can be called in. */
export type ExtensionCapabilityScope = 'app' | 'branch' | 'project' | 'session';
/** A contribution family: the manifest key a contribution is declared under. */
export type ExtensionContributionFamily = 'commands' | 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'routes' | 'sessionSummarySections' | 'settingsSections' | 'sidePanels' | 'slashCommands' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
/** How a contribution's entry module runs. */
export type ExtensionContributionRuntime = 'federated-module' | 'trusted-renderer';
/** Where a contribution's entry module runs. */
export type ExtensionExecutionPlacement = 'frame' | 'host-renderer';
/** Whether OpenWaggle installs the package's prebuilt artifacts or builds it locally. */
export type ExtensionInstallSource = 'local-build' | 'prebuilt';
/** The projects and sessions a contribution is limited to. */
export type ExtensionContributionTargetView = {
    readonly projectPaths?: readonly string[];
    readonly sessionIds?: readonly string[];
};
/** The tool calls, custom messages and interactions a renderer contribution handles. */
export type ExtensionContributionMatchView = {
    readonly toolNames?: readonly string[];
    readonly customMessageNames?: readonly string[];
    readonly interactionKinds?: readonly string[];
};
/** A broker capability the extension uses, with the methods and scopes it calls. */
export type ExtensionCapabilityDeclaration = {
    readonly id: string;
    readonly methods?: readonly string[];
    readonly scopes?: readonly ExtensionCapabilityScope[];
};
/** A command or slash command. */
export type ExtensionCommandContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly category?: string;
    readonly target?: ExtensionContributionTargetView;
};
/**
 * A contribution that mounts an entry module: a route, or a settings section, dialog, renderer
 * or status widget.
 */
export type ExtensionSurfaceContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
};
/** A side panel's Panel rail icon: a Lucide icon name in kebab-case, or a package `.svg` file. */
export type ExtensionSidePanelIcon = string | {
    readonly svg: string;
};
/** A side panel, with its optional Panel rail icon. */
export type ExtensionSidePanelContribution = {
    readonly capability?: string;
    readonly method?: string;
    readonly methods?: readonly string[];
    readonly id: string;
    readonly title: string;
    readonly runtime: ExtensionContributionRuntime;
    readonly execution: ExtensionExecutionPlacement;
    readonly entry: string;
    readonly target?: ExtensionContributionTargetView;
    readonly matches?: ExtensionContributionMatchView;
    readonly icon?: ExtensionSidePanelIcon;
};
/** Any contribution that mounts an entry module. */
export type ExtensionEntryContribution = ExtensionSidePanelContribution | ExtensionSurfaceContribution;
/** A row of a Session Summary section. */
export type ExtensionSessionSummaryRow = {
    readonly id: string;
    readonly label: string;
    readonly value?: string;
    readonly badge?: string;
    readonly count?: number;
    readonly resourceId?: string;
    readonly action?: {
        readonly family: 'commands' | 'dialogs' | 'sidePanels';
        readonly contributionId: string;
    };
};
/** Whether a Session Summary section starts expanded, can collapse, and collapses by itself. */
export type ExtensionSessionSummaryDisclosure = {
    readonly defaultExpanded?: boolean;
    readonly collapsible?: boolean;
    readonly autoCollapseAfterMs?: number;
};
/** The status a Session Summary section shows. */
export type ExtensionSessionSummaryState = {
    readonly status: 'failure';
    readonly message: string;
} | {
    readonly status: 'live' | 'loading';
    readonly message?: string;
} | {
    readonly status: 'ready';
};
/** A declarative Session Summary section. */
export type ExtensionSessionSummaryContribution = {
    readonly id: string;
    readonly title: string;
    readonly placement?: 'context' | 'coordination' | 'details';
    readonly target?: ExtensionContributionTargetView;
    readonly disclosure?: ExtensionSessionSummaryDisclosure;
    readonly state?: ExtensionSessionSummaryState;
    readonly rows: readonly ExtensionSessionSummaryRow[];
};
/** Where a Memory provider stores notes: on the local computer or in a cloud service. */
export type ExtensionMemoryProviderStorageKind = 'cloud' | 'local';
/** Which Memory scope a provider supports: personal notes or project notes. */
export type ExtensionMemoryProviderScopeKind = 'personal' | 'project';
/** Static metadata for a Memory provider registered by the extension at run time. */
export type ExtensionMemoryProviderContribution = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly storageKind: ExtensionMemoryProviderStorageKind;
    readonly scopes: readonly ExtensionMemoryProviderScopeKind[];
    readonly readOnly?: boolean;
    readonly settingsSectionId?: string;
};
/** Every contribution a manifest declares, by family. */
export type ExtensionContributions = {
    readonly commands?: readonly ExtensionCommandContribution[];
    readonly slashCommands?: readonly ExtensionCommandContribution[];
    readonly routes?: readonly ExtensionSurfaceContribution[];
    readonly settingsSections?: readonly ExtensionSurfaceContribution[];
    readonly sidePanels?: readonly ExtensionSidePanelContribution[];
    readonly dialogs?: readonly ExtensionSurfaceContribution[];
    readonly transcriptRenderers?: readonly ExtensionSurfaceContribution[];
    readonly toolRenderers?: readonly ExtensionSurfaceContribution[];
    readonly customMessageRenderers?: readonly ExtensionSurfaceContribution[];
    readonly interactionRenderers?: readonly ExtensionSurfaceContribution[];
    readonly statusWidgets?: readonly ExtensionSurfaceContribution[];
    readonly sessionSummarySections?: readonly ExtensionSessionSummaryContribution[];
    readonly memoryProviders?: readonly ExtensionMemoryProviderContribution[];
};
/** A contribution registered at runtime, with its family. */
export type ExtensionContributionRegistration = {
    readonly family: 'commands' | 'slashCommands';
    readonly contribution: ExtensionCommandContribution;
} | {
    readonly family: 'customMessageRenderers' | 'dialogs' | 'interactionRenderers' | 'settingsSections' | 'statusWidgets' | 'toolRenderers' | 'transcriptRenderers';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'routes';
    readonly contribution: ExtensionSurfaceContribution;
} | {
    readonly family: 'sessionSummarySections';
    readonly contribution: ExtensionSessionSummaryContribution;
} | {
    readonly family: 'sidePanels';
    readonly contribution: ExtensionSidePanelContribution;
};
/** A runtime contribution to remove, by family and id. */
export type ExtensionContributionUnregistration = {
    readonly family: ExtensionContributionFamily;
    readonly contributionId: string;
};
/** A binary or package command the extension needs before it runs. */
export type ExtensionRuntimeRequirementDeclaration = {
    readonly id: string;
    readonly label: string;
    readonly kind?: 'binary' | 'command';
    readonly command?: string;
    readonly binary?: string;
};
/** A documentation topic the extension ships. */
export type ExtensionDocsTopicDeclaration = {
    readonly id: string;
    readonly title: string;
    readonly path: string;
    readonly description?: string;
    readonly aliases?: readonly string[];
    readonly keywords?: readonly string[];
};
/** An `openwaggle.extension.json` manifest. */
export type OpenWaggleExtensionManifest = {
    readonly manifestVersion: 1;
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    /** The Browse category: memory, workflow, usage, providers, devops, preview-and-files, agent-setup or themes. Any other value, or none, is listed as Other (ADR 0096). */
    readonly category?: string;
    readonly sdk: {
        readonly openwaggle: string;
    };
    readonly sourceFiles: readonly string[];
    readonly builtArtifacts: readonly string[];
    readonly install?: {
        readonly source: ExtensionInstallSource;
    };
    readonly build?: {
        readonly command: string;
        readonly outputs?: readonly string[];
    };
    readonly docs?: {
        readonly topics?: readonly ExtensionDocsTopicDeclaration[];
    };
    readonly network?: {
        readonly origins: readonly string[];
    };
    readonly openUrlSchemes?: readonly string[];
    readonly capabilities?: readonly ExtensionCapabilityDeclaration[];
    readonly contributions?: ExtensionContributions;
    readonly pi?: {
        readonly resourceRoots?: readonly string[];
    };
    readonly trusted?: {
        readonly main?: string;
        readonly renderer?: string;
    };
    readonly runtimeRequirements?: readonly ExtensionRuntimeRequirementDeclaration[];
};
```

### Declarations from `dist/theme-types.d.ts`

```ts
export type OpenWaggleExtensionColorScheme = 'dark' | 'light' | 'high-contrast-dark' | 'high-contrast-light';
export interface OpenWaggleExtensionTypeScaleEntry {
    readonly fontSize: string;
    readonly lineHeight: string;
}
export interface OpenWaggleExtensionThemeTokens {
    readonly color: {
        readonly background: string;
        readonly surface: string;
        readonly surfaceRaised: string;
        readonly surfaceHover: string;
        readonly surfaceActive: string;
        readonly border: string;
        readonly borderStrong: string;
        readonly text: string;
        readonly textSubtle: string;
        readonly textMuted: string;
        readonly textDim: string;
        readonly accent: string;
        readonly accentDim: string;
        readonly success: string;
        readonly danger: string;
        readonly dangerText: string;
        readonly warning: string;
        readonly info: string;
        readonly infoText: string;
        readonly review: string;
        readonly plan: string;
        readonly progress: string;
        readonly neutral: string;
    };
    readonly typography: {
        readonly sansFamily: string;
        readonly monoFamily: string;
        readonly typeScale: {
            readonly xs: OpenWaggleExtensionTypeScaleEntry;
            readonly sm: OpenWaggleExtensionTypeScaleEntry;
            readonly base: OpenWaggleExtensionTypeScaleEntry;
            readonly lg: OpenWaggleExtensionTypeScaleEntry;
            readonly xl: OpenWaggleExtensionTypeScaleEntry;
            readonly twoXl: OpenWaggleExtensionTypeScaleEntry;
        };
    };
    readonly spacing: {
        readonly unit: string;
    };
    readonly radius: {
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
        readonly threeXl: string;
        readonly fourXl: string;
    };
    readonly shadow: {
        readonly twoXs: string;
        readonly xs: string;
        readonly sm: string;
        readonly md: string;
        readonly lg: string;
        readonly xl: string;
        readonly twoXl: string;
    };
    readonly focus: {
        readonly ring: string;
        readonly shadow: string;
    };
}
export type OpenWaggleExtensionThemeCssVariables = OpenWaggleExtensionThemeTokens;
export interface OpenWaggleExtensionTheme {
    readonly colorScheme: OpenWaggleExtensionColorScheme;
    readonly tokens: OpenWaggleExtensionThemeTokens;
    readonly cssVariables: OpenWaggleExtensionThemeCssVariables;
}
export interface OpenWaggleExtensionThemeCssVariableEntry {
    readonly name: string;
    readonly value: string;
}
export type ExtensionThemeCssVariableResolver = (cssVariable: string, fallback: string) => string;
export interface CreateOpenWaggleExtensionThemeOptions {
    readonly colorScheme?: OpenWaggleExtensionColorScheme;
    readonly resolveCssVariable?: ExtensionThemeCssVariableResolver;
}
```

### Declarations from `dist/validation-types.d.ts`

```ts
/**
 * One reason a value failed validation. `path` is the dotted field path the host reports in its
 * diagnostics, such as `contributions.sidePanels.0.icon`, with array items by index, and
 * `(root)` for the value itself. It is empty when reading the value threw, for example from a
 * throwing getter or a Proxy.
 */
export interface ExtensionValidationIssue {
    readonly path: string;
    readonly message: string;
}
/**
 * What a `validate*` helper returns: the valid value, or every issue it found. A valid value may
 * carry `warnings`, for parts OpenWaggle ignores without failing it, such as a manifest's
 * `openUrlSchemes` entry that is not on OpenWaggle's allow list.
 */
export type ExtensionValidationResult<TValue> = {
    readonly success: true;
    readonly value: TValue;
    readonly warnings?: readonly ExtensionValidationIssue[];
} | {
    readonly success: false;
    readonly issues: readonly ExtensionValidationIssue[];
};
```
