# @openwaggle/pi-waggle

Package path: `packages/pi-waggle`

## Export `.`

Types: `dist/index.d.ts`

### Declarations from `dist/index.d.ts`

```ts
export * from './commands.js';
export * from './extension.js';
export * from './mode-state.js';
export * from './preset-storage.js';
export * from './presets.js';
export * from './protocol.js';
export * from './renderers.js';
export * from './stop-policy.js';
```

### Declarations from `dist/commands.d.ts`

```ts
export type PiWaggleCommandIntent = {
    readonly type: 'menu';
} | {
    readonly type: 'activate-preset';
    readonly presetId: string;
    readonly prompt?: string;
} | {
    readonly type: 'create-preset';
} | {
    readonly type: 'edit-preset';
    readonly presetId?: string;
} | {
    readonly type: 'edit-config';
} | {
    readonly type: 'edit-turns';
    readonly maxTurns?: string;
} | {
    readonly type: 'disable';
};
export declare function parsePiWaggleCommandArgs(args: string): PiWaggleCommandIntent;
```

### Declarations from `dist/extension.d.ts`

```ts
import defaultPiWaggleExtension from './default-extension.js';
export * from './loop.js';
export default defaultPiWaggleExtension;
```

### Declarations from `dist/default-extension.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
export default function defaultPiWaggleExtension(pi: ExtensionAPI): void;
```

### Declarations from `dist/loop.d.ts`

```ts
import type { AgentEndEvent, ExtensionAPI, ExtensionContext, ExtensionFactory, TurnEndEvent } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig, WaggleTurn } from '@openwaggle/waggle-core';
import { onPiWaggleSettledAgentEnd } from './settled-run.js';
export { onPiWaggleSettledAgentEnd };
export type PiWaggleModel = NonNullable<ReturnType<ExtensionContext['modelRegistry']['find']>>;
export type PiWaggleCustomMessage = Parameters<ExtensionAPI['sendMessage']>[0];
export type PiWaggleSendMessageOptions = NonNullable<Parameters<ExtensionAPI['sendMessage']>[1]>;
export interface PiWaggleTurnMetadataInput {
    readonly turnNumber: number;
    readonly agentIndex: number;
}
export interface PiWaggleTurnCompleteInput<TMeta> {
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
    readonly messages: AgentEndEvent['messages'];
}
export interface PiWaggleTurnDecision {
    readonly continue: boolean;
}
export interface PiWaggleTurnMessageInput<TMeta> {
    readonly model: PiWaggleModel;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleStartNextTurnInput<TMeta> extends PiWaggleTurnMessageInput<TMeta> {
    readonly message: PiWaggleCustomMessage;
}
export interface PiWaggleResolveTurnModelInput<TMeta> {
    readonly ctx: PiWaggleExtensionContext;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleExtensionInput<TMeta> {
    readonly config: WaggleConfig;
    readonly createTurnMetadata: (input: PiWaggleTurnMetadataInput) => TMeta;
    readonly onTurnComplete: (input: PiWaggleTurnCompleteInput<TMeta>) => PiWaggleTurnDecision | Promise<PiWaggleTurnDecision>;
    readonly buildTurnMessage: (input: PiWaggleTurnMessageInput<TMeta>) => PiWaggleCustomMessage;
    readonly resolveTurnModel?: (input: PiWaggleResolveTurnModelInput<TMeta>) => PiWaggleModel | Promise<PiWaggleModel>;
    readonly startNextTurn?: (input: PiWaggleStartNextTurnInput<TMeta>) => void | Promise<void>;
    /**
     * Checked just before the default scheduler starts the next turn; false ends the Waggle there,
     * as when the host's Stop is pressed between turns.
     */
    readonly canStartNextTurn?: () => boolean;
    readonly onActiveTurnChange?: (meta: TMeta) => void;
    readonly onTurnStart?: (meta: TMeta) => void;
}
export interface PiWaggleLoopInput<TMeta> extends PiWaggleExtensionInput<TMeta> {
    readonly onComplete: () => void;
    readonly onError: (error: unknown) => void;
}
export type PiWaggleAgentEndHandler = (event: AgentEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export type PiWaggleTurnEndHandler = (event: TurnEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export interface PiWaggleExtensionContext {
    readonly modelRegistry: Pick<ExtensionContext['modelRegistry'], 'find'>;
}
export interface PiWaggleLoopApi {
    readonly sendMessage: ExtensionAPI['sendMessage'];
    readonly setModel: ExtensionAPI['setModel'];
}
export interface PiWaggleExtensionApi extends PiWaggleLoopApi {
    readonly onAgentEnd: (handler: PiWaggleAgentEndHandler) => void;
}
export interface PiWaggleExtensionController {
    readonly factory: ExtensionFactory;
    readonly done: Promise<void>;
    /** Ends the loop with `error`, such as a turn the host could not start. */
    readonly fail: (error: unknown) => void;
}
export declare function createPiWaggleLoopHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleAgentEndHandler;
export interface PiWaggleTurnCompletionHandlers {
    readonly onTurnEnd: PiWaggleTurnEndHandler;
    readonly onAgentEnd: PiWaggleAgentEndHandler;
}
export declare function createPiWaggleTurnCompletionHandlers<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnCompletionHandlers;
export declare function createPiWaggleTurnEndHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnEndHandler;
export declare function registerPiWaggleLoop<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleExtensionApi): void;
export declare function createPiWaggleExtension<TMeta>(input: PiWaggleExtensionInput<TMeta>): PiWaggleExtensionController;
```

### Declarations from `dist/settled-run.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PiWaggleAgentEndHandler, PiWaggleExtensionContext } from './loop.js';
/**
 * Runs `handler` with a turn's messages once Pi has settled its run. Pi emits `agent_end` for a
 * failed request it is about to retry, after overflow compaction, and before a queued
 * continuation, each with only that attempt's new messages; only `agent_settled` means nothing
 * follows. Advancing earlier would steer the next turn into the retry and judge the turn by its
 * failed attempt, so every `agent_end` until then is gathered into one. A run the user aborted
 * (Escape) settles with `aborted`: its turn is not judged and no next turn starts; `onAborted`
 * runs instead, and the run's messages are dropped, so they never join a later turn.
 */
export declare function onPiWaggleSettledAgentEnd(pi: Pick<ExtensionAPI, 'on'>, handler: PiWaggleAgentEndHandler, options?: {
    readonly onAborted?: (ctx: PiWaggleExtensionContext) => void | Promise<void>;
}): void;
```

### Declarations from `dist/mode-state.d.ts`

```ts
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig } from '@openwaggle/waggle-core';
import { type PiWaggleModeState } from './protocol.js';
export interface PiWaggleModeStateWriter {
    readonly appendCustomEntry: (customType: string, data?: unknown) => string | undefined;
}
export interface PiWaggleModeStateReader {
    readonly getBranch: () => readonly SessionEntry[];
}
export declare function enabledPiWaggleModeState(input: {
    readonly config: WaggleConfig;
    readonly presetId?: string;
    readonly updatedAt?: number;
}): PiWaggleModeState;
export declare function disabledPiWaggleModeState(input?: {
    readonly updatedAt?: number;
}): PiWaggleModeState;
export declare function appendPiWaggleModeState(writer: PiWaggleModeStateWriter, state: PiWaggleModeState): string | undefined;
export declare function latestPiWaggleModeStateFromEntries(entries: readonly SessionEntry[]): PiWaggleModeState | null;
export declare function latestPiWaggleModeStateFromBranch(sessionManager: PiWaggleModeStateReader): PiWaggleModeState | null;
```

### Declarations from `dist/protocol.d.ts`

```ts
import { type WaggleAgentColor, type WaggleConfig } from '@openwaggle/waggle-core';
export declare const PI_WAGGLE_USER_REQUEST_CUSTOM_TYPE = "pi-waggle.user-request";
export declare const PI_WAGGLE_TURN_CUSTOM_TYPE = "pi-waggle.turn";
export declare const PI_WAGGLE_MODE_STATE_CUSTOM_TYPE = "pi-waggle.mode-state";
export interface PiWaggleTurnDetails {
    readonly runId: string;
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentModel: string;
    readonly agentColor: WaggleAgentColor;
}
export interface PiWaggleModeState {
    readonly enabled: boolean;
    readonly presetId?: string;
    readonly config?: WaggleConfig;
    readonly updatedAt: number;
}
export declare function createPiWaggleTurnDetails(input: PiWaggleTurnDetails): PiWaggleTurnDetails;
export declare function parsePiWaggleTurnDetails(value: unknown): PiWaggleTurnDetails | null;
export declare function createPiWaggleModeState(input: PiWaggleModeState): PiWaggleModeState;
export declare function parsePiWaggleModeState(value: unknown): PiWaggleModeState | null;
```

### Declarations from `dist/preset-storage.d.ts`

```ts
import { type WagglePreset } from '@openwaggle/waggle-core';
import { type PiWaggleSettingsFields } from './waggle-settings-file.js';
export { isPiWaggleRemoved, piWaggleNewerWins, piWaggleRemovals, SEQUENTIAL_REMOVED_KEY, type PiWaggleRemovable, } from './waggle-removals.js';
export { readPiWaggleSettingsFields, updatePiWaggleSettingsFields, type PiWaggleSettingsFields, type PiWaggleSettingsValue, } from './waggle-settings-file.js';
export interface PiWagglePresetsFileData {
    readonly wagglePresets: readonly WagglePreset[];
    readonly hiddenBuiltInPresetIds: readonly string[];
}
/** The legacy `waggle-presets.json` of the user. It is read, and no longer written. */
export declare function getPiWaggleUserPresetsPath(agentDir?: string): string;
/** The legacy `waggle-presets.json` of a project. It is read, and no longer written. */
export declare function getPiWaggleProjectPresetsPath(projectPath: string): string;
/** Where a warning about a file goes: `console.warn`, or a logger the host passes in. */
export type PiWaggleWarn = (message: string, file: string) => void;
/**
 * The legacy `waggle-presets.json`'s presets; a file that is not there holds none. As before
 * ADR 0103, a file whose top level is not an object (a list, a string) holds none either, and
 * `warn` names it, once per file in this process, so reading and the migration's seeding go on
 * without it. A file that is not JSON still fails the read.
 */
export declare function readPiWagglePresetsFileData(filePath: string, warn?: PiWaggleWarn): Promise<PiWagglePresetsFileData>;
export declare function readPiWagglePresetsFile(filePath: string): Promise<readonly WagglePreset[]>;
export declare function writePiWagglePresetsFileData(filePath: string, data: PiWagglePresetsFileData): Promise<void>;
export declare function writePiWagglePresetsFile(filePath: string, presets: readonly WagglePreset[]): Promise<void>;
/** The user's `waggle.json`: Pi's own folder, which `pi-waggle` reads and writes. */
export declare function getPiWaggleUserSettingsPath(agentDir?: string): string;
/** A project's `.pi/waggle.json`, which `pi-waggle` reads and writes. */
export declare function getPiWaggleProjectSettingsPath(projectPath: string): string;
/** The user's `~/.openwaggle/waggle.json`: the OpenWaggle app's file, which `pi-waggle` reads and never writes. */
export declare function getOpenWaggleUserSettingsPath(home?: string): string;
/** A project's `.openwaggle/waggle.json`, the app's, which `pi-waggle` reads and never writes. */
export declare function getOpenWaggleProjectSettingsPath(projectPath: string): string;
/** The presets and hidden built-in ids of the `sequential` section of a file's keys. */
export declare function piWaggleSequentialData(fields: PiWaggleSettingsFields): PiWagglePresetsFileData;
/**
 * One folder's presets (ADR 0103): the `sequential` section of its `waggle.json`, or, while that
 * file has none, the legacy `waggle-presets.json` beside it. `legacy` is that file's presets.
 * Once the section is there the legacy file is not read, which is how a delete or a restore
 * reaches what the legacy file held: `pi-waggle`'s first write copies it into the section.
 */
export declare function piWaggleScopeData(fields: PiWaggleSettingsFields, legacy: PiWagglePresetsFileData): PiWagglePresetsFileData;
/**
 * One scope's pairs as two lists (ADR 0103), the app's and Pi's side, from the three files that
 * can hold them. `pi` is the `.pi/waggle.json`'s keys and `legacy` the `waggle-presets.json`
 * beside it, read by the rule above; `openwaggle` is the app's `waggle.json`'s keys. Each side
 * reads both folders and writes its own. For an id both lists hold, the entry with the greater
 * `updatedAt` stays in its list and the other is dropped, and a tie stays in the list of `own`,
 * the side that reads: so an edit on either side reaches the other whichever file held the pair
 * first, and the lists can be combined in either order. The app's `sequential.removed` records
 * hide an entry of `piFiles` while it keeps the recorded `updatedAt`, which is how a pair deleted
 * in the app disappears in `pi`, unless `pi` saved a newer one under that id since. `pi` never
 * writes the app's file, and the app never writes Pi's.
 */
export declare function piWaggleScopeLayers(input: {
    readonly pi: PiWaggleSettingsFields;
    readonly legacy: PiWagglePresetsFileData;
    readonly openwaggle: PiWaggleSettingsFields;
    readonly own: 'pi' | 'openwaggle';
}): {
    readonly piFiles: PiWagglePresetsFileData;
    readonly openwaggleFile: PiWagglePresetsFileData;
};
/**
 * The presets of a `waggle.json`'s `sequential` section: the legacy `waggle-presets.json`'s
 * `wagglePresets` and `hiddenBuiltInPresetIds` under the names `presets` and
 * `hiddenBuiltInPresetIds`. Nothing else in the file is read.
 */
export declare function readPiWaggleSettingsFileData(filePath: string): Promise<PiWagglePresetsFileData>;
/**
 * Changes the `presets` and `hiddenBuiltInPresetIds` of the file's `sequential` section in one
 * read-change-write. Every other key of the file, `parallel` first among them, and every other
 * key of the section goes back as it was. A `sequential` that is not an object is refused.
 */
export declare function updatePiWaggleSettingsFileData(filePath: string, update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData): Promise<void>;
/**
 * `updatePiWaggleSettingsFileData` for the `waggle.json` `pi-waggle` owns. While the file has no
 * `sequential` section, `update` gets the presets and hidden built-in ids of the legacy
 * `waggle-presets.json` beside it, and the write puts the result in the new section: the first
 * write migrates the legacy file, which is never written or deleted (ADR 0103). A legacy file that
 * cannot be read fails the write, so it is not left behind unread.
 */
export declare function updatePiWaggleScopeFileData(filePath: string, update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData): Promise<void>;
/** Replaces the `sequential` section's presets and hidden built-ins; see the update above. */
export declare function writePiWaggleSettingsFileData(filePath: string, data: PiWagglePresetsFileData): Promise<void>;
/**
 * Several files' presets as one, lowest priority first: a later preset replaces an earlier one of
 * the same id, and every file's hidden built-ins hide.
 */
export declare function combinePiWagglePresetFiles(files: readonly PiWagglePresetsFileData[]): PiWagglePresetsFileData;
```

### Declarations from `dist/waggle-settings-file.d.ts`

```ts
/** One value of a `waggle.json`, as stored: JSON that this package has not checked. */
export type PiWaggleSettingsValue = string | number | boolean | null | object | undefined;
/** A `waggle.json` as stored: its top-level keys. */
export type PiWaggleSettingsFields = Readonly<Record<string, PiWaggleSettingsValue>>;
export declare function isRecord(value: unknown): value is PiWaggleSettingsFields;
/** The file's JSON, `{}` when it is not there or blank; a file that is not JSON fails the read. */
export declare function readJsonValue(filePath: string): Promise<unknown>;
/**
 * The file's top-level keys, empty when it is not there. A file that is not JSON, or whose top
 * level is not an object, fails the read, so a write never overwrites it.
 */
export declare function readPiWaggleSettingsFields(filePath: string): Promise<Readonly<Record<string, PiWaggleSettingsValue>>>;
/**
 * Reads the file, applies `update` to its top-level keys and writes the result through a
 * temporary file and a rename, so a reader never sees half a file. A key the update leaves alone
 * goes back as it was read, and the file keeps its mode and, if it is a symbolic link, its link.
 * `waggle.json` has one writer per scope but two sections, so every writer goes through here and
 * keeps the section it does not own.
 */
export declare function updatePiWaggleSettingsFields(filePath: string, update: (fields: PiWaggleSettingsFields) => PiWaggleSettingsFields | Promise<PiWaggleSettingsFields>): Promise<void>;
```

### Declarations from `dist/waggle-removals.d.ts`

```ts
/** The list in a `waggle.json`'s `sequential` section that records the pairs the app deleted. */
export declare const SEQUENTIAL_REMOVED_KEY = "removed";
/** An entry a removal record can name: a pair or a Lineup, which both carry `updatedAt`. */
export interface PiWaggleRemovable {
    readonly id: string;
    readonly updatedAt: number;
}
/**
 * The removal records of a `waggle.json` section's `key` list (ADR 0103), by id. OpenWaggle writes
 * one when its Delete reaches an entry that a file it never writes holds. A record is
 * `{ id, fingerprint }`, where the fingerprint is the `updatedAt` the removed entry had; anything
 * else in the list is ignored.
 */
export declare function piWaggleRemovals(section: unknown, key: string): Map<string, number>;
/**
 * Whether a record hides `entry`: only while the entry is the one that was removed. The same id
 * with another `updatedAt` is a new or changed entry, and shows.
 */
export declare function isPiWaggleRemoved(records: ReadonlyMap<string, number>, entry: PiWaggleRemovable): boolean;
/**
 * Two lists of entries of one scope, the caller's own file's and the other side's, with each id
 * left in one of them (ADR 0103): the entry with the greater `updatedAt` stays, and a tie stays
 * in `own`. Both sides apply the rule, so an edit in either app reaches the other whichever file
 * held the pair first.
 */
export declare function piWaggleNewerWins<Entry extends PiWaggleRemovable>(own: readonly Entry[], other: readonly Entry[]): {
    own: Entry[];
    other: Entry[];
};
```

### Declarations from `dist/presets.d.ts`

```ts
import { type WagglePreset, type WaggleConfig } from '@openwaggle/waggle-core';
export type PiWagglePresetScope = 'built-in' | 'user' | 'project';
export type PiWaggleEditablePresetScope = Exclude<PiWagglePresetScope, 'built-in'>;
export interface PiWagglePresetLayers {
    readonly builtIns: readonly WagglePreset[];
    readonly userPresets: readonly WagglePreset[];
    readonly projectPresets: readonly WagglePreset[];
    readonly userHiddenBuiltInPresetIds: readonly string[];
    readonly projectHiddenBuiltInPresetIds: readonly string[];
}
export interface PiWaggleResolvedPreset {
    readonly preset: WagglePreset;
    readonly scope: PiWagglePresetScope;
}
export interface PiWaggleHiddenBuiltInPreset {
    readonly preset: WagglePreset;
    readonly scope: PiWaggleEditablePresetScope;
}
export declare function loadPiWagglePresetLayers(cwd?: string): Promise<PiWagglePresetLayers>;
export declare function mergePiWagglePresetLayers(layers: PiWagglePresetLayers): readonly PiWaggleResolvedPreset[];
export declare function resolvedPresetsForUi(layers: PiWagglePresetLayers): PiWaggleResolvedPreset[];
export declare function hiddenBuiltInPresetsForUi(layers: PiWagglePresetLayers): PiWaggleHiddenBuiltInPreset[];
export declare function presetScopeLabel(scope: PiWaggleEditablePresetScope): "Project (.pi/waggle.json)" | "User (~/.pi/agent/waggle.json)";
export declare function savePiWagglePreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly preset: WagglePreset;
}): Promise<void>;
export declare function deletePiWaggleCustomPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function suppressPiWaggleBuiltInPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function restorePiWaggleBuiltInPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function buildEditablePreset(input: {
    readonly base: Omit<WagglePreset, 'id' | 'createdAt' | 'updatedAt' | 'isBuiltIn'>;
    readonly existingId?: string;
    readonly existingIds: ReadonlySet<string>;
    readonly existingCreatedAt?: number;
}): {
    id: string;
    name: string;
    description: string;
    config: WaggleConfig;
    isBuiltIn: false;
    createdAt: number;
    updatedAt: number;
};
```

### Declarations from `dist/renderers.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
type MessageRendererRegistrar = Pick<ExtensionAPI, 'registerMessageRenderer'>;
export declare function registerPiWaggleRenderers(pi: MessageRendererRegistrar): void;
export {};
```

### Declarations from `dist/stop-policy.d.ts`

```ts
import type { AgentEndEvent } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig, WaggleConsensusCheckResult } from '@openwaggle/waggle-core';
import { type WaggleAgreementState } from '@openwaggle/waggle-core';
import { type PiAssistantMessage } from './turn-agreement.js';
interface UnresolvedToolCall {
    readonly id: string;
    readonly name: string;
}
export interface PiWaggleTurnSummary {
    readonly responseText: string;
    readonly hasToolCalls: boolean;
    readonly unresolvedToolCalls: readonly UnresolvedToolCall[];
    readonly aborted: boolean;
    readonly terminalError?: string;
    /**
     * Whether the turn's error can recover on a later turn. False for an error that would fail
     * every turn, such as a rejected sign-in or a missing model; absent means recoverable.
     */
    readonly terminalErrorRecoverable?: boolean;
    /** The agent called `waggle_agree` (and it succeeded) this turn. */
    readonly calledAgree: boolean;
    /** The reason the agent gave `waggle_agree`, when it gave one. */
    readonly agreeReason?: string;
    /** The turn called a tool that writes to the project (`edit`, `write`). */
    readonly madeChanges: boolean;
}
export interface PiWaggleTurnSummaryOptions {
    /**
     * Classifies a turn's final error. A host decides with its provider's error rules, such as
     * Pi's retryable-error check; without it every error counts as recoverable.
     */
    readonly isRecoverableError?: (message: PiAssistantMessage) => boolean;
}
export interface PiWaggleStopPolicyState {
    readonly consecutiveErrorTurns: number;
    readonly successfulTurnCount: number;
    readonly lastAssistantTexts: readonly [string, string];
    /** Which agents' `waggle_agree` calls still stand (see `recordWaggleAgreementTurn`). */
    readonly agreement: WaggleAgreementState;
}
export interface PiWaggleStopPolicyDecision {
    readonly continue: boolean;
    readonly state: PiWaggleStopPolicyState;
    readonly turnSucceeded: boolean;
    readonly consensus?: WaggleConsensusCheckResult;
    readonly stop?: {
        readonly classification: 'complete' | 'stopped';
        readonly reason: string;
    };
}
export declare function createPiWaggleStopPolicyState(): PiWaggleStopPolicyState;
export declare function summarizePiWaggleTurnMessages(messages: readonly AgentEndEvent['messages'][number][], options?: PiWaggleTurnSummaryOptions): PiWaggleTurnSummary;
export declare function evaluatePiWaggleStopPolicy(input: {
    readonly config: WaggleConfig;
    readonly turnNumber: number;
    readonly summary: PiWaggleTurnSummary;
    readonly state: PiWaggleStopPolicyState;
    readonly agentLabel: string;
}): PiWaggleStopPolicyDecision;
export {};
```

### Declarations from `dist/turn-agreement.d.ts`

```ts
import type { AgentEndEvent } from '@earendil-works/pi-coding-agent';
import { type WaggleAgreementState, type WaggleConsensusCheckResult } from '@openwaggle/waggle-core';
export type PiAssistantMessage = Extract<AgentEndEvent['messages'][number], {
    readonly role: 'assistant';
}>;
export type PiToolResultMessage = Extract<AgentEndEvent['messages'][number], {
    readonly role: 'toolResult';
}>;
export declare function isAssistantMessage(message: AgentEndEvent['messages'][number]): message is PiAssistantMessage;
export declare function isToolResultMessage(message: AgentEndEvent['messages'][number]): message is PiToolResultMessage;
export declare function agreementCall(messages: readonly AgentEndEvent['messages'][number][]): {
    calledAgree: boolean;
    agreeReason: string | undefined;
};
export declare function madeProjectChanges(assistantMessages: readonly PiAssistantMessage[]): boolean;
export declare function toolAgreementResult(state: WaggleAgreementState): WaggleConsensusCheckResult;
```

## Export `./commands`

Types: `dist/commands.d.ts`

### Declarations from `dist/commands.d.ts`

```ts
export type PiWaggleCommandIntent = {
    readonly type: 'menu';
} | {
    readonly type: 'activate-preset';
    readonly presetId: string;
    readonly prompt?: string;
} | {
    readonly type: 'create-preset';
} | {
    readonly type: 'edit-preset';
    readonly presetId?: string;
} | {
    readonly type: 'edit-config';
} | {
    readonly type: 'edit-turns';
    readonly maxTurns?: string;
} | {
    readonly type: 'disable';
};
export declare function parsePiWaggleCommandArgs(args: string): PiWaggleCommandIntent;
```

## Export `./extension`

Types: `dist/extension.d.ts`

### Declarations from `dist/extension.d.ts`

```ts
import defaultPiWaggleExtension from './default-extension.js';
export * from './loop.js';
export default defaultPiWaggleExtension;
```

### Declarations from `dist/default-extension.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
export default function defaultPiWaggleExtension(pi: ExtensionAPI): void;
```

### Declarations from `dist/loop.d.ts`

```ts
import type { AgentEndEvent, ExtensionAPI, ExtensionContext, ExtensionFactory, TurnEndEvent } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig, WaggleTurn } from '@openwaggle/waggle-core';
import { onPiWaggleSettledAgentEnd } from './settled-run.js';
export { onPiWaggleSettledAgentEnd };
export type PiWaggleModel = NonNullable<ReturnType<ExtensionContext['modelRegistry']['find']>>;
export type PiWaggleCustomMessage = Parameters<ExtensionAPI['sendMessage']>[0];
export type PiWaggleSendMessageOptions = NonNullable<Parameters<ExtensionAPI['sendMessage']>[1]>;
export interface PiWaggleTurnMetadataInput {
    readonly turnNumber: number;
    readonly agentIndex: number;
}
export interface PiWaggleTurnCompleteInput<TMeta> {
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
    readonly messages: AgentEndEvent['messages'];
}
export interface PiWaggleTurnDecision {
    readonly continue: boolean;
}
export interface PiWaggleTurnMessageInput<TMeta> {
    readonly model: PiWaggleModel;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleStartNextTurnInput<TMeta> extends PiWaggleTurnMessageInput<TMeta> {
    readonly message: PiWaggleCustomMessage;
}
export interface PiWaggleResolveTurnModelInput<TMeta> {
    readonly ctx: PiWaggleExtensionContext;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleExtensionInput<TMeta> {
    readonly config: WaggleConfig;
    readonly createTurnMetadata: (input: PiWaggleTurnMetadataInput) => TMeta;
    readonly onTurnComplete: (input: PiWaggleTurnCompleteInput<TMeta>) => PiWaggleTurnDecision | Promise<PiWaggleTurnDecision>;
    readonly buildTurnMessage: (input: PiWaggleTurnMessageInput<TMeta>) => PiWaggleCustomMessage;
    readonly resolveTurnModel?: (input: PiWaggleResolveTurnModelInput<TMeta>) => PiWaggleModel | Promise<PiWaggleModel>;
    readonly startNextTurn?: (input: PiWaggleStartNextTurnInput<TMeta>) => void | Promise<void>;
    /**
     * Checked just before the default scheduler starts the next turn; false ends the Waggle there,
     * as when the host's Stop is pressed between turns.
     */
    readonly canStartNextTurn?: () => boolean;
    readonly onActiveTurnChange?: (meta: TMeta) => void;
    readonly onTurnStart?: (meta: TMeta) => void;
}
export interface PiWaggleLoopInput<TMeta> extends PiWaggleExtensionInput<TMeta> {
    readonly onComplete: () => void;
    readonly onError: (error: unknown) => void;
}
export type PiWaggleAgentEndHandler = (event: AgentEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export type PiWaggleTurnEndHandler = (event: TurnEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export interface PiWaggleExtensionContext {
    readonly modelRegistry: Pick<ExtensionContext['modelRegistry'], 'find'>;
}
export interface PiWaggleLoopApi {
    readonly sendMessage: ExtensionAPI['sendMessage'];
    readonly setModel: ExtensionAPI['setModel'];
}
export interface PiWaggleExtensionApi extends PiWaggleLoopApi {
    readonly onAgentEnd: (handler: PiWaggleAgentEndHandler) => void;
}
export interface PiWaggleExtensionController {
    readonly factory: ExtensionFactory;
    readonly done: Promise<void>;
    /** Ends the loop with `error`, such as a turn the host could not start. */
    readonly fail: (error: unknown) => void;
}
export declare function createPiWaggleLoopHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleAgentEndHandler;
export interface PiWaggleTurnCompletionHandlers {
    readonly onTurnEnd: PiWaggleTurnEndHandler;
    readonly onAgentEnd: PiWaggleAgentEndHandler;
}
export declare function createPiWaggleTurnCompletionHandlers<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnCompletionHandlers;
export declare function createPiWaggleTurnEndHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnEndHandler;
export declare function registerPiWaggleLoop<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleExtensionApi): void;
export declare function createPiWaggleExtension<TMeta>(input: PiWaggleExtensionInput<TMeta>): PiWaggleExtensionController;
```

### Declarations from `dist/settled-run.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PiWaggleAgentEndHandler, PiWaggleExtensionContext } from './loop.js';
/**
 * Runs `handler` with a turn's messages once Pi has settled its run. Pi emits `agent_end` for a
 * failed request it is about to retry, after overflow compaction, and before a queued
 * continuation, each with only that attempt's new messages; only `agent_settled` means nothing
 * follows. Advancing earlier would steer the next turn into the retry and judge the turn by its
 * failed attempt, so every `agent_end` until then is gathered into one. A run the user aborted
 * (Escape) settles with `aborted`: its turn is not judged and no next turn starts; `onAborted`
 * runs instead, and the run's messages are dropped, so they never join a later turn.
 */
export declare function onPiWaggleSettledAgentEnd(pi: Pick<ExtensionAPI, 'on'>, handler: PiWaggleAgentEndHandler, options?: {
    readonly onAborted?: (ctx: PiWaggleExtensionContext) => void | Promise<void>;
}): void;
```

## Export `./loop`

Types: `dist/loop.d.ts`

### Declarations from `dist/loop.d.ts`

```ts
import type { AgentEndEvent, ExtensionAPI, ExtensionContext, ExtensionFactory, TurnEndEvent } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig, WaggleTurn } from '@openwaggle/waggle-core';
import { onPiWaggleSettledAgentEnd } from './settled-run.js';
export { onPiWaggleSettledAgentEnd };
export type PiWaggleModel = NonNullable<ReturnType<ExtensionContext['modelRegistry']['find']>>;
export type PiWaggleCustomMessage = Parameters<ExtensionAPI['sendMessage']>[0];
export type PiWaggleSendMessageOptions = NonNullable<Parameters<ExtensionAPI['sendMessage']>[1]>;
export interface PiWaggleTurnMetadataInput {
    readonly turnNumber: number;
    readonly agentIndex: number;
}
export interface PiWaggleTurnCompleteInput<TMeta> {
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
    readonly messages: AgentEndEvent['messages'];
}
export interface PiWaggleTurnDecision {
    readonly continue: boolean;
}
export interface PiWaggleTurnMessageInput<TMeta> {
    readonly model: PiWaggleModel;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleStartNextTurnInput<TMeta> extends PiWaggleTurnMessageInput<TMeta> {
    readonly message: PiWaggleCustomMessage;
}
export interface PiWaggleResolveTurnModelInput<TMeta> {
    readonly ctx: PiWaggleExtensionContext;
    readonly turn: WaggleTurn;
    readonly meta: TMeta;
}
export interface PiWaggleExtensionInput<TMeta> {
    readonly config: WaggleConfig;
    readonly createTurnMetadata: (input: PiWaggleTurnMetadataInput) => TMeta;
    readonly onTurnComplete: (input: PiWaggleTurnCompleteInput<TMeta>) => PiWaggleTurnDecision | Promise<PiWaggleTurnDecision>;
    readonly buildTurnMessage: (input: PiWaggleTurnMessageInput<TMeta>) => PiWaggleCustomMessage;
    readonly resolveTurnModel?: (input: PiWaggleResolveTurnModelInput<TMeta>) => PiWaggleModel | Promise<PiWaggleModel>;
    readonly startNextTurn?: (input: PiWaggleStartNextTurnInput<TMeta>) => void | Promise<void>;
    /**
     * Checked just before the default scheduler starts the next turn; false ends the Waggle there,
     * as when the host's Stop is pressed between turns.
     */
    readonly canStartNextTurn?: () => boolean;
    readonly onActiveTurnChange?: (meta: TMeta) => void;
    readonly onTurnStart?: (meta: TMeta) => void;
}
export interface PiWaggleLoopInput<TMeta> extends PiWaggleExtensionInput<TMeta> {
    readonly onComplete: () => void;
    readonly onError: (error: unknown) => void;
}
export type PiWaggleAgentEndHandler = (event: AgentEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export type PiWaggleTurnEndHandler = (event: TurnEndEvent, ctx: PiWaggleExtensionContext) => Promise<void> | void;
export interface PiWaggleExtensionContext {
    readonly modelRegistry: Pick<ExtensionContext['modelRegistry'], 'find'>;
}
export interface PiWaggleLoopApi {
    readonly sendMessage: ExtensionAPI['sendMessage'];
    readonly setModel: ExtensionAPI['setModel'];
}
export interface PiWaggleExtensionApi extends PiWaggleLoopApi {
    readonly onAgentEnd: (handler: PiWaggleAgentEndHandler) => void;
}
export interface PiWaggleExtensionController {
    readonly factory: ExtensionFactory;
    readonly done: Promise<void>;
    /** Ends the loop with `error`, such as a turn the host could not start. */
    readonly fail: (error: unknown) => void;
}
export declare function createPiWaggleLoopHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleAgentEndHandler;
export interface PiWaggleTurnCompletionHandlers {
    readonly onTurnEnd: PiWaggleTurnEndHandler;
    readonly onAgentEnd: PiWaggleAgentEndHandler;
}
export declare function createPiWaggleTurnCompletionHandlers<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnCompletionHandlers;
export declare function createPiWaggleTurnEndHandler<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleLoopApi): PiWaggleTurnEndHandler;
export declare function registerPiWaggleLoop<TMeta>(input: PiWaggleLoopInput<TMeta>, api: PiWaggleExtensionApi): void;
export declare function createPiWaggleExtension<TMeta>(input: PiWaggleExtensionInput<TMeta>): PiWaggleExtensionController;
```

### Declarations from `dist/settled-run.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { PiWaggleAgentEndHandler, PiWaggleExtensionContext } from './loop.js';
/**
 * Runs `handler` with a turn's messages once Pi has settled its run. Pi emits `agent_end` for a
 * failed request it is about to retry, after overflow compaction, and before a queued
 * continuation, each with only that attempt's new messages; only `agent_settled` means nothing
 * follows. Advancing earlier would steer the next turn into the retry and judge the turn by its
 * failed attempt, so every `agent_end` until then is gathered into one. A run the user aborted
 * (Escape) settles with `aborted`: its turn is not judged and no next turn starts; `onAborted`
 * runs instead, and the run's messages are dropped, so they never join a later turn.
 */
export declare function onPiWaggleSettledAgentEnd(pi: Pick<ExtensionAPI, 'on'>, handler: PiWaggleAgentEndHandler, options?: {
    readonly onAborted?: (ctx: PiWaggleExtensionContext) => void | Promise<void>;
}): void;
```

## Export `./mode-state`

Types: `dist/mode-state.d.ts`

### Declarations from `dist/mode-state.d.ts`

```ts
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig } from '@openwaggle/waggle-core';
import { type PiWaggleModeState } from './protocol.js';
export interface PiWaggleModeStateWriter {
    readonly appendCustomEntry: (customType: string, data?: unknown) => string | undefined;
}
export interface PiWaggleModeStateReader {
    readonly getBranch: () => readonly SessionEntry[];
}
export declare function enabledPiWaggleModeState(input: {
    readonly config: WaggleConfig;
    readonly presetId?: string;
    readonly updatedAt?: number;
}): PiWaggleModeState;
export declare function disabledPiWaggleModeState(input?: {
    readonly updatedAt?: number;
}): PiWaggleModeState;
export declare function appendPiWaggleModeState(writer: PiWaggleModeStateWriter, state: PiWaggleModeState): string | undefined;
export declare function latestPiWaggleModeStateFromEntries(entries: readonly SessionEntry[]): PiWaggleModeState | null;
export declare function latestPiWaggleModeStateFromBranch(sessionManager: PiWaggleModeStateReader): PiWaggleModeState | null;
```

### Declarations from `dist/protocol.d.ts`

```ts
import { type WaggleAgentColor, type WaggleConfig } from '@openwaggle/waggle-core';
export declare const PI_WAGGLE_USER_REQUEST_CUSTOM_TYPE = "pi-waggle.user-request";
export declare const PI_WAGGLE_TURN_CUSTOM_TYPE = "pi-waggle.turn";
export declare const PI_WAGGLE_MODE_STATE_CUSTOM_TYPE = "pi-waggle.mode-state";
export interface PiWaggleTurnDetails {
    readonly runId: string;
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentModel: string;
    readonly agentColor: WaggleAgentColor;
}
export interface PiWaggleModeState {
    readonly enabled: boolean;
    readonly presetId?: string;
    readonly config?: WaggleConfig;
    readonly updatedAt: number;
}
export declare function createPiWaggleTurnDetails(input: PiWaggleTurnDetails): PiWaggleTurnDetails;
export declare function parsePiWaggleTurnDetails(value: unknown): PiWaggleTurnDetails | null;
export declare function createPiWaggleModeState(input: PiWaggleModeState): PiWaggleModeState;
export declare function parsePiWaggleModeState(value: unknown): PiWaggleModeState | null;
```

## Export `./preset-storage`

Types: `dist/preset-storage.d.ts`

### Declarations from `dist/preset-storage.d.ts`

```ts
import { type WagglePreset } from '@openwaggle/waggle-core';
import { type PiWaggleSettingsFields } from './waggle-settings-file.js';
export { isPiWaggleRemoved, piWaggleNewerWins, piWaggleRemovals, SEQUENTIAL_REMOVED_KEY, type PiWaggleRemovable, } from './waggle-removals.js';
export { readPiWaggleSettingsFields, updatePiWaggleSettingsFields, type PiWaggleSettingsFields, type PiWaggleSettingsValue, } from './waggle-settings-file.js';
export interface PiWagglePresetsFileData {
    readonly wagglePresets: readonly WagglePreset[];
    readonly hiddenBuiltInPresetIds: readonly string[];
}
/** The legacy `waggle-presets.json` of the user. It is read, and no longer written. */
export declare function getPiWaggleUserPresetsPath(agentDir?: string): string;
/** The legacy `waggle-presets.json` of a project. It is read, and no longer written. */
export declare function getPiWaggleProjectPresetsPath(projectPath: string): string;
/** Where a warning about a file goes: `console.warn`, or a logger the host passes in. */
export type PiWaggleWarn = (message: string, file: string) => void;
/**
 * The legacy `waggle-presets.json`'s presets; a file that is not there holds none. As before
 * ADR 0103, a file whose top level is not an object (a list, a string) holds none either, and
 * `warn` names it, once per file in this process, so reading and the migration's seeding go on
 * without it. A file that is not JSON still fails the read.
 */
export declare function readPiWagglePresetsFileData(filePath: string, warn?: PiWaggleWarn): Promise<PiWagglePresetsFileData>;
export declare function readPiWagglePresetsFile(filePath: string): Promise<readonly WagglePreset[]>;
export declare function writePiWagglePresetsFileData(filePath: string, data: PiWagglePresetsFileData): Promise<void>;
export declare function writePiWagglePresetsFile(filePath: string, presets: readonly WagglePreset[]): Promise<void>;
/** The user's `waggle.json`: Pi's own folder, which `pi-waggle` reads and writes. */
export declare function getPiWaggleUserSettingsPath(agentDir?: string): string;
/** A project's `.pi/waggle.json`, which `pi-waggle` reads and writes. */
export declare function getPiWaggleProjectSettingsPath(projectPath: string): string;
/** The user's `~/.openwaggle/waggle.json`: the OpenWaggle app's file, which `pi-waggle` reads and never writes. */
export declare function getOpenWaggleUserSettingsPath(home?: string): string;
/** A project's `.openwaggle/waggle.json`, the app's, which `pi-waggle` reads and never writes. */
export declare function getOpenWaggleProjectSettingsPath(projectPath: string): string;
/** The presets and hidden built-in ids of the `sequential` section of a file's keys. */
export declare function piWaggleSequentialData(fields: PiWaggleSettingsFields): PiWagglePresetsFileData;
/**
 * One folder's presets (ADR 0103): the `sequential` section of its `waggle.json`, or, while that
 * file has none, the legacy `waggle-presets.json` beside it. `legacy` is that file's presets.
 * Once the section is there the legacy file is not read, which is how a delete or a restore
 * reaches what the legacy file held: `pi-waggle`'s first write copies it into the section.
 */
export declare function piWaggleScopeData(fields: PiWaggleSettingsFields, legacy: PiWagglePresetsFileData): PiWagglePresetsFileData;
/**
 * One scope's pairs as two lists (ADR 0103), the app's and Pi's side, from the three files that
 * can hold them. `pi` is the `.pi/waggle.json`'s keys and `legacy` the `waggle-presets.json`
 * beside it, read by the rule above; `openwaggle` is the app's `waggle.json`'s keys. Each side
 * reads both folders and writes its own. For an id both lists hold, the entry with the greater
 * `updatedAt` stays in its list and the other is dropped, and a tie stays in the list of `own`,
 * the side that reads: so an edit on either side reaches the other whichever file held the pair
 * first, and the lists can be combined in either order. The app's `sequential.removed` records
 * hide an entry of `piFiles` while it keeps the recorded `updatedAt`, which is how a pair deleted
 * in the app disappears in `pi`, unless `pi` saved a newer one under that id since. `pi` never
 * writes the app's file, and the app never writes Pi's.
 */
export declare function piWaggleScopeLayers(input: {
    readonly pi: PiWaggleSettingsFields;
    readonly legacy: PiWagglePresetsFileData;
    readonly openwaggle: PiWaggleSettingsFields;
    readonly own: 'pi' | 'openwaggle';
}): {
    readonly piFiles: PiWagglePresetsFileData;
    readonly openwaggleFile: PiWagglePresetsFileData;
};
/**
 * The presets of a `waggle.json`'s `sequential` section: the legacy `waggle-presets.json`'s
 * `wagglePresets` and `hiddenBuiltInPresetIds` under the names `presets` and
 * `hiddenBuiltInPresetIds`. Nothing else in the file is read.
 */
export declare function readPiWaggleSettingsFileData(filePath: string): Promise<PiWagglePresetsFileData>;
/**
 * Changes the `presets` and `hiddenBuiltInPresetIds` of the file's `sequential` section in one
 * read-change-write. Every other key of the file, `parallel` first among them, and every other
 * key of the section goes back as it was. A `sequential` that is not an object is refused.
 */
export declare function updatePiWaggleSettingsFileData(filePath: string, update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData): Promise<void>;
/**
 * `updatePiWaggleSettingsFileData` for the `waggle.json` `pi-waggle` owns. While the file has no
 * `sequential` section, `update` gets the presets and hidden built-in ids of the legacy
 * `waggle-presets.json` beside it, and the write puts the result in the new section: the first
 * write migrates the legacy file, which is never written or deleted (ADR 0103). A legacy file that
 * cannot be read fails the write, so it is not left behind unread.
 */
export declare function updatePiWaggleScopeFileData(filePath: string, update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData): Promise<void>;
/** Replaces the `sequential` section's presets and hidden built-ins; see the update above. */
export declare function writePiWaggleSettingsFileData(filePath: string, data: PiWagglePresetsFileData): Promise<void>;
/**
 * Several files' presets as one, lowest priority first: a later preset replaces an earlier one of
 * the same id, and every file's hidden built-ins hide.
 */
export declare function combinePiWagglePresetFiles(files: readonly PiWagglePresetsFileData[]): PiWagglePresetsFileData;
```

### Declarations from `dist/waggle-settings-file.d.ts`

```ts
/** One value of a `waggle.json`, as stored: JSON that this package has not checked. */
export type PiWaggleSettingsValue = string | number | boolean | null | object | undefined;
/** A `waggle.json` as stored: its top-level keys. */
export type PiWaggleSettingsFields = Readonly<Record<string, PiWaggleSettingsValue>>;
export declare function isRecord(value: unknown): value is PiWaggleSettingsFields;
/** The file's JSON, `{}` when it is not there or blank; a file that is not JSON fails the read. */
export declare function readJsonValue(filePath: string): Promise<unknown>;
/**
 * The file's top-level keys, empty when it is not there. A file that is not JSON, or whose top
 * level is not an object, fails the read, so a write never overwrites it.
 */
export declare function readPiWaggleSettingsFields(filePath: string): Promise<Readonly<Record<string, PiWaggleSettingsValue>>>;
/**
 * Reads the file, applies `update` to its top-level keys and writes the result through a
 * temporary file and a rename, so a reader never sees half a file. A key the update leaves alone
 * goes back as it was read, and the file keeps its mode and, if it is a symbolic link, its link.
 * `waggle.json` has one writer per scope but two sections, so every writer goes through here and
 * keeps the section it does not own.
 */
export declare function updatePiWaggleSettingsFields(filePath: string, update: (fields: PiWaggleSettingsFields) => PiWaggleSettingsFields | Promise<PiWaggleSettingsFields>): Promise<void>;
```

### Declarations from `dist/waggle-removals.d.ts`

```ts
/** The list in a `waggle.json`'s `sequential` section that records the pairs the app deleted. */
export declare const SEQUENTIAL_REMOVED_KEY = "removed";
/** An entry a removal record can name: a pair or a Lineup, which both carry `updatedAt`. */
export interface PiWaggleRemovable {
    readonly id: string;
    readonly updatedAt: number;
}
/**
 * The removal records of a `waggle.json` section's `key` list (ADR 0103), by id. OpenWaggle writes
 * one when its Delete reaches an entry that a file it never writes holds. A record is
 * `{ id, fingerprint }`, where the fingerprint is the `updatedAt` the removed entry had; anything
 * else in the list is ignored.
 */
export declare function piWaggleRemovals(section: unknown, key: string): Map<string, number>;
/**
 * Whether a record hides `entry`: only while the entry is the one that was removed. The same id
 * with another `updatedAt` is a new or changed entry, and shows.
 */
export declare function isPiWaggleRemoved(records: ReadonlyMap<string, number>, entry: PiWaggleRemovable): boolean;
/**
 * Two lists of entries of one scope, the caller's own file's and the other side's, with each id
 * left in one of them (ADR 0103): the entry with the greater `updatedAt` stays, and a tie stays
 * in `own`. Both sides apply the rule, so an edit in either app reaches the other whichever file
 * held the pair first.
 */
export declare function piWaggleNewerWins<Entry extends PiWaggleRemovable>(own: readonly Entry[], other: readonly Entry[]): {
    own: Entry[];
    other: Entry[];
};
```

## Export `./presets`

Types: `dist/presets.d.ts`

### Declarations from `dist/presets.d.ts`

```ts
import { type WagglePreset, type WaggleConfig } from '@openwaggle/waggle-core';
export type PiWagglePresetScope = 'built-in' | 'user' | 'project';
export type PiWaggleEditablePresetScope = Exclude<PiWagglePresetScope, 'built-in'>;
export interface PiWagglePresetLayers {
    readonly builtIns: readonly WagglePreset[];
    readonly userPresets: readonly WagglePreset[];
    readonly projectPresets: readonly WagglePreset[];
    readonly userHiddenBuiltInPresetIds: readonly string[];
    readonly projectHiddenBuiltInPresetIds: readonly string[];
}
export interface PiWaggleResolvedPreset {
    readonly preset: WagglePreset;
    readonly scope: PiWagglePresetScope;
}
export interface PiWaggleHiddenBuiltInPreset {
    readonly preset: WagglePreset;
    readonly scope: PiWaggleEditablePresetScope;
}
export declare function loadPiWagglePresetLayers(cwd?: string): Promise<PiWagglePresetLayers>;
export declare function mergePiWagglePresetLayers(layers: PiWagglePresetLayers): readonly PiWaggleResolvedPreset[];
export declare function resolvedPresetsForUi(layers: PiWagglePresetLayers): PiWaggleResolvedPreset[];
export declare function hiddenBuiltInPresetsForUi(layers: PiWagglePresetLayers): PiWaggleHiddenBuiltInPreset[];
export declare function presetScopeLabel(scope: PiWaggleEditablePresetScope): "Project (.pi/waggle.json)" | "User (~/.pi/agent/waggle.json)";
export declare function savePiWagglePreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly preset: WagglePreset;
}): Promise<void>;
export declare function deletePiWaggleCustomPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function suppressPiWaggleBuiltInPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function restorePiWaggleBuiltInPreset(input: {
    readonly cwd?: string;
    readonly scope: PiWaggleEditablePresetScope;
    readonly presetId: string;
}): Promise<void>;
export declare function buildEditablePreset(input: {
    readonly base: Omit<WagglePreset, 'id' | 'createdAt' | 'updatedAt' | 'isBuiltIn'>;
    readonly existingId?: string;
    readonly existingIds: ReadonlySet<string>;
    readonly existingCreatedAt?: number;
}): {
    id: string;
    name: string;
    description: string;
    config: WaggleConfig;
    isBuiltIn: false;
    createdAt: number;
    updatedAt: number;
};
```

## Export `./protocol`

Types: `dist/protocol.d.ts`

### Declarations from `dist/protocol.d.ts`

```ts
import { type WaggleAgentColor, type WaggleConfig } from '@openwaggle/waggle-core';
export declare const PI_WAGGLE_USER_REQUEST_CUSTOM_TYPE = "pi-waggle.user-request";
export declare const PI_WAGGLE_TURN_CUSTOM_TYPE = "pi-waggle.turn";
export declare const PI_WAGGLE_MODE_STATE_CUSTOM_TYPE = "pi-waggle.mode-state";
export interface PiWaggleTurnDetails {
    readonly runId: string;
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentModel: string;
    readonly agentColor: WaggleAgentColor;
}
export interface PiWaggleModeState {
    readonly enabled: boolean;
    readonly presetId?: string;
    readonly config?: WaggleConfig;
    readonly updatedAt: number;
}
export declare function createPiWaggleTurnDetails(input: PiWaggleTurnDetails): PiWaggleTurnDetails;
export declare function parsePiWaggleTurnDetails(value: unknown): PiWaggleTurnDetails | null;
export declare function createPiWaggleModeState(input: PiWaggleModeState): PiWaggleModeState;
export declare function parsePiWaggleModeState(value: unknown): PiWaggleModeState | null;
```

## Export `./renderers`

Types: `dist/renderers.d.ts`

### Declarations from `dist/renderers.d.ts`

```ts
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
type MessageRendererRegistrar = Pick<ExtensionAPI, 'registerMessageRenderer'>;
export declare function registerPiWaggleRenderers(pi: MessageRendererRegistrar): void;
export {};
```

## Export `./stop-policy`

Types: `dist/stop-policy.d.ts`

### Declarations from `dist/stop-policy.d.ts`

```ts
import type { AgentEndEvent } from '@earendil-works/pi-coding-agent';
import type { WaggleConfig, WaggleConsensusCheckResult } from '@openwaggle/waggle-core';
import { type WaggleAgreementState } from '@openwaggle/waggle-core';
import { type PiAssistantMessage } from './turn-agreement.js';
interface UnresolvedToolCall {
    readonly id: string;
    readonly name: string;
}
export interface PiWaggleTurnSummary {
    readonly responseText: string;
    readonly hasToolCalls: boolean;
    readonly unresolvedToolCalls: readonly UnresolvedToolCall[];
    readonly aborted: boolean;
    readonly terminalError?: string;
    /**
     * Whether the turn's error can recover on a later turn. False for an error that would fail
     * every turn, such as a rejected sign-in or a missing model; absent means recoverable.
     */
    readonly terminalErrorRecoverable?: boolean;
    /** The agent called `waggle_agree` (and it succeeded) this turn. */
    readonly calledAgree: boolean;
    /** The reason the agent gave `waggle_agree`, when it gave one. */
    readonly agreeReason?: string;
    /** The turn called a tool that writes to the project (`edit`, `write`). */
    readonly madeChanges: boolean;
}
export interface PiWaggleTurnSummaryOptions {
    /**
     * Classifies a turn's final error. A host decides with its provider's error rules, such as
     * Pi's retryable-error check; without it every error counts as recoverable.
     */
    readonly isRecoverableError?: (message: PiAssistantMessage) => boolean;
}
export interface PiWaggleStopPolicyState {
    readonly consecutiveErrorTurns: number;
    readonly successfulTurnCount: number;
    readonly lastAssistantTexts: readonly [string, string];
    /** Which agents' `waggle_agree` calls still stand (see `recordWaggleAgreementTurn`). */
    readonly agreement: WaggleAgreementState;
}
export interface PiWaggleStopPolicyDecision {
    readonly continue: boolean;
    readonly state: PiWaggleStopPolicyState;
    readonly turnSucceeded: boolean;
    readonly consensus?: WaggleConsensusCheckResult;
    readonly stop?: {
        readonly classification: 'complete' | 'stopped';
        readonly reason: string;
    };
}
export declare function createPiWaggleStopPolicyState(): PiWaggleStopPolicyState;
export declare function summarizePiWaggleTurnMessages(messages: readonly AgentEndEvent['messages'][number][], options?: PiWaggleTurnSummaryOptions): PiWaggleTurnSummary;
export declare function evaluatePiWaggleStopPolicy(input: {
    readonly config: WaggleConfig;
    readonly turnNumber: number;
    readonly summary: PiWaggleTurnSummary;
    readonly state: PiWaggleStopPolicyState;
    readonly agentLabel: string;
}): PiWaggleStopPolicyDecision;
export {};
```

### Declarations from `dist/turn-agreement.d.ts`

```ts
import type { AgentEndEvent } from '@earendil-works/pi-coding-agent';
import { type WaggleAgreementState, type WaggleConsensusCheckResult } from '@openwaggle/waggle-core';
export type PiAssistantMessage = Extract<AgentEndEvent['messages'][number], {
    readonly role: 'assistant';
}>;
export type PiToolResultMessage = Extract<AgentEndEvent['messages'][number], {
    readonly role: 'toolResult';
}>;
export declare function isAssistantMessage(message: AgentEndEvent['messages'][number]): message is PiAssistantMessage;
export declare function isToolResultMessage(message: AgentEndEvent['messages'][number]): message is PiToolResultMessage;
export declare function agreementCall(messages: readonly AgentEndEvent['messages'][number][]): {
    calledAgree: boolean;
    agreeReason: string | undefined;
};
export declare function madeProjectChanges(assistantMessages: readonly PiAssistantMessage[]): boolean;
export declare function toolAgreementResult(state: WaggleAgreementState): WaggleConsensusCheckResult;
```
