# @openwaggle/waggle-core

Package path: `packages/waggle-core`

## Export `.`

Types: `dist/index.d.ts`

### Declarations from `dist/index.d.ts`

```ts
export * from './agreement.js';
export * from './config.js';
export * from './consensus.js';
export * from './events.js';
export * from './presets.js';
export * from './prompts.js';
export * from './state.js';
export * from './turn-policy.js';
```

### Declarations from `dist/agreement.d.ts`

```ts
/** The tool each Waggle agent calls to say it has nothing left to add. */
export declare const WAGGLE_AGREE_TOOL_NAME = "waggle_agree";
/**
 * Tools that write to the project. A turn that calls one changed something the other agent has
 * not seen, so its own agreement does not count for the other agent.
 */
export declare const WAGGLE_CHANGE_TOOL_NAMES: readonly ['edit', 'write'];
/** What one finished turn did, as far as agreement is concerned. */
export interface WaggleAgreementTurn {
    readonly turnNumber: number;
    /** The agent called `waggle_agree` (and the call succeeded). */
    readonly calledAgree: boolean;
    /** The turn used a tool that writes to the project. */
    readonly madeChanges: boolean;
    /** The reason the agent gave to `waggle_agree`, if any. */
    readonly agreeReason?: string;
}
export interface WaggleAgreementState {
    /** Whether each agent's latest agreement still stands, indexed by agent. */
    readonly agreed: readonly [boolean, boolean];
    readonly reasons: readonly [string | undefined, string | undefined];
}
export interface WaggleAgreementUpdate {
    readonly state: WaggleAgreementState;
    /** Both agents' agreements stand: the Waggle may stop early. */
    readonly reached: boolean;
}
export declare function createWaggleAgreementState(): WaggleAgreementState;
/**
 * The agreement rule. An agent's agreement is its latest `waggle_agree` call, and it stands until
 * the other agent next does something substantive:
 *
 * - A turn that calls `waggle_agree` records that agent's agreement.
 * - A turn that calls it but also writes to the project records the agreement and withdraws the
 *   other agent's: it has not seen those changes.
 * - A turn that does not call it is substantive (the agent still had something to add): it
 *   withdraws that agent's own agreement and the other's.
 *
 * The Waggle has reached agreement when both agreements stand after a turn.
 */
export declare function recordWaggleAgreementTurn(state: WaggleAgreementState, turn: WaggleAgreementTurn): WaggleAgreementUpdate;
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

### Declarations from `dist/consensus.d.ts`

```ts
export interface WaggleConsensusSignal {
    readonly type: 'explicit-agreement' | 'no-new-information' | 'action-convergence' | 'turn-limit';
    readonly confidence: number;
    readonly reason: string;
}
export interface WaggleConsensusCheckResult {
    readonly reached: boolean;
    readonly confidence: number;
    readonly reason: string;
    readonly signals: readonly WaggleConsensusSignal[];
}
export declare function evaluateConsensus(signals: readonly WaggleConsensusSignal[]): WaggleConsensusCheckResult;
export declare function checkConsensus(lastTwoMessages: readonly [string, string], totalTurns: number, maxTurns: number): WaggleConsensusCheckResult;
```

### Declarations from `dist/events.d.ts`

```ts
import type { WaggleAgentColor, WaggleCollaborationMode } from './config.js';
import type { WaggleStopReason, WaggleTurn } from './turn-policy.js';
export interface WaggleTurnMetadata {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentColor: WaggleAgentColor;
    readonly agentModel: string;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}
export type WaggleEngineEvent = {
    readonly type: 'turn-start';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'turn-end';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'collaboration-complete';
    readonly reason: WaggleStopReason;
};
export declare function metadataForWaggleTurn(input: {
    readonly turn: WaggleTurn;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}): WaggleTurnMetadata;
```

### Declarations from `dist/turn-policy.d.ts`

```ts
import type { WaggleAgentSlot, WaggleConfig } from './config.js';
export interface WaggleTurn {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agent: WaggleAgentSlot;
}
export type WaggleStopReason = 'turn-limit' | 'agreement' | 'user-stop' | 'terminal-error';
export interface WaggleTurnCompletion {
    readonly turnNumber: number;
    /** The agents agreed this turn; it stops the Waggle only while `stop.stopEarlyOnAgreement` is on. */
    readonly agreementReached?: boolean;
    readonly terminalError?: string;
}
export interface WaggleTurnDecision {
    readonly continue: boolean;
    readonly reason?: WaggleStopReason;
    readonly nextTurn?: WaggleTurn;
}
export declare function getWaggleTurnAgentIndex(turnNumber: number): 0 | 1;
export declare function getWaggleTurn(config: WaggleConfig, turnNumber: number): WaggleTurn;
export declare function decideNextWaggleTurn(config: WaggleConfig, completion: WaggleTurnCompletion): WaggleTurnDecision;
```

### Declarations from `dist/presets.d.ts`

```ts
import { type WagglePreset } from './config.js';
export declare const BUILT_IN_WAGGLE_PRESETS: readonly WagglePreset[];
export declare function mergeWagglePresets(input: {
    readonly builtIns?: readonly WagglePreset[];
    readonly globalPresets?: readonly WagglePreset[];
    readonly projectPresets?: readonly WagglePreset[];
}): readonly WagglePreset[];
```

### Declarations from `dist/prompts.d.ts`

```ts
import type { WaggleConfig } from './config.js';
export interface BuildWaggleTurnPromptInput {
    readonly config: WaggleConfig;
    readonly turnNumber: number;
    readonly userPrompt: string;
}
export declare function buildWaggleTurnPrompt(input: BuildWaggleTurnPromptInput): string;
```

### Declarations from `dist/state.d.ts`

```ts
import type { WaggleConfig } from './config.js';
import type { WaggleTurnMetadata } from './events.js';
import { type WaggleStopReason, type WaggleTurnCompletion } from './turn-policy.js';
export type WaggleRunStatus = 'running' | 'complete';
export interface WaggleRunState {
    readonly config: WaggleConfig;
    readonly sessionId?: string;
    readonly status: WaggleRunStatus;
    readonly currentTurn: WaggleTurnMetadata | null;
    readonly completedTurns: readonly WaggleTurnMetadata[];
    readonly stopReason?: WaggleStopReason;
}
export declare function startWaggleRun(input: {
    readonly config: WaggleConfig;
    readonly sessionId?: string;
}): WaggleRunState;
export declare function completeWaggleTurn(state: WaggleRunState, completion: WaggleTurnCompletion): WaggleRunState;
```

## Export `./config`

Types: `dist/config.d.ts`

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

## Export `./consensus`

Types: `dist/consensus.d.ts`

### Declarations from `dist/consensus.d.ts`

```ts
export interface WaggleConsensusSignal {
    readonly type: 'explicit-agreement' | 'no-new-information' | 'action-convergence' | 'turn-limit';
    readonly confidence: number;
    readonly reason: string;
}
export interface WaggleConsensusCheckResult {
    readonly reached: boolean;
    readonly confidence: number;
    readonly reason: string;
    readonly signals: readonly WaggleConsensusSignal[];
}
export declare function evaluateConsensus(signals: readonly WaggleConsensusSignal[]): WaggleConsensusCheckResult;
export declare function checkConsensus(lastTwoMessages: readonly [string, string], totalTurns: number, maxTurns: number): WaggleConsensusCheckResult;
```

## Export `./events`

Types: `dist/events.d.ts`

### Declarations from `dist/events.d.ts`

```ts
import type { WaggleAgentColor, WaggleCollaborationMode } from './config.js';
import type { WaggleStopReason, WaggleTurn } from './turn-policy.js';
export interface WaggleTurnMetadata {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentColor: WaggleAgentColor;
    readonly agentModel: string;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}
export type WaggleEngineEvent = {
    readonly type: 'turn-start';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'turn-end';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'collaboration-complete';
    readonly reason: WaggleStopReason;
};
export declare function metadataForWaggleTurn(input: {
    readonly turn: WaggleTurn;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}): WaggleTurnMetadata;
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

### Declarations from `dist/turn-policy.d.ts`

```ts
import type { WaggleAgentSlot, WaggleConfig } from './config.js';
export interface WaggleTurn {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agent: WaggleAgentSlot;
}
export type WaggleStopReason = 'turn-limit' | 'agreement' | 'user-stop' | 'terminal-error';
export interface WaggleTurnCompletion {
    readonly turnNumber: number;
    /** The agents agreed this turn; it stops the Waggle only while `stop.stopEarlyOnAgreement` is on. */
    readonly agreementReached?: boolean;
    readonly terminalError?: string;
}
export interface WaggleTurnDecision {
    readonly continue: boolean;
    readonly reason?: WaggleStopReason;
    readonly nextTurn?: WaggleTurn;
}
export declare function getWaggleTurnAgentIndex(turnNumber: number): 0 | 1;
export declare function getWaggleTurn(config: WaggleConfig, turnNumber: number): WaggleTurn;
export declare function decideNextWaggleTurn(config: WaggleConfig, completion: WaggleTurnCompletion): WaggleTurnDecision;
```

## Export `./presets`

Types: `dist/presets.d.ts`

### Declarations from `dist/presets.d.ts`

```ts
import { type WagglePreset } from './config.js';
export declare const BUILT_IN_WAGGLE_PRESETS: readonly WagglePreset[];
export declare function mergeWagglePresets(input: {
    readonly builtIns?: readonly WagglePreset[];
    readonly globalPresets?: readonly WagglePreset[];
    readonly projectPresets?: readonly WagglePreset[];
}): readonly WagglePreset[];
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

## Export `./prompts`

Types: `dist/prompts.d.ts`

### Declarations from `dist/prompts.d.ts`

```ts
import type { WaggleConfig } from './config.js';
export interface BuildWaggleTurnPromptInput {
    readonly config: WaggleConfig;
    readonly turnNumber: number;
    readonly userPrompt: string;
}
export declare function buildWaggleTurnPrompt(input: BuildWaggleTurnPromptInput): string;
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

## Export `./state`

Types: `dist/state.d.ts`

### Declarations from `dist/state.d.ts`

```ts
import type { WaggleConfig } from './config.js';
import type { WaggleTurnMetadata } from './events.js';
import { type WaggleStopReason, type WaggleTurnCompletion } from './turn-policy.js';
export type WaggleRunStatus = 'running' | 'complete';
export interface WaggleRunState {
    readonly config: WaggleConfig;
    readonly sessionId?: string;
    readonly status: WaggleRunStatus;
    readonly currentTurn: WaggleTurnMetadata | null;
    readonly completedTurns: readonly WaggleTurnMetadata[];
    readonly stopReason?: WaggleStopReason;
}
export declare function startWaggleRun(input: {
    readonly config: WaggleConfig;
    readonly sessionId?: string;
}): WaggleRunState;
export declare function completeWaggleTurn(state: WaggleRunState, completion: WaggleTurnCompletion): WaggleRunState;
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```

### Declarations from `dist/events.d.ts`

```ts
import type { WaggleAgentColor, WaggleCollaborationMode } from './config.js';
import type { WaggleStopReason, WaggleTurn } from './turn-policy.js';
export interface WaggleTurnMetadata {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agentLabel: string;
    readonly agentColor: WaggleAgentColor;
    readonly agentModel: string;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}
export type WaggleEngineEvent = {
    readonly type: 'turn-start';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'turn-end';
    readonly meta: WaggleTurnMetadata;
} | {
    readonly type: 'collaboration-complete';
    readonly reason: WaggleStopReason;
};
export declare function metadataForWaggleTurn(input: {
    readonly turn: WaggleTurn;
    readonly collaborationMode: WaggleCollaborationMode;
    readonly sessionId?: string;
}): WaggleTurnMetadata;
```

### Declarations from `dist/turn-policy.d.ts`

```ts
import type { WaggleAgentSlot, WaggleConfig } from './config.js';
export interface WaggleTurn {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agent: WaggleAgentSlot;
}
export type WaggleStopReason = 'turn-limit' | 'agreement' | 'user-stop' | 'terminal-error';
export interface WaggleTurnCompletion {
    readonly turnNumber: number;
    /** The agents agreed this turn; it stops the Waggle only while `stop.stopEarlyOnAgreement` is on. */
    readonly agreementReached?: boolean;
    readonly terminalError?: string;
}
export interface WaggleTurnDecision {
    readonly continue: boolean;
    readonly reason?: WaggleStopReason;
    readonly nextTurn?: WaggleTurn;
}
export declare function getWaggleTurnAgentIndex(turnNumber: number): 0 | 1;
export declare function getWaggleTurn(config: WaggleConfig, turnNumber: number): WaggleTurn;
export declare function decideNextWaggleTurn(config: WaggleConfig, completion: WaggleTurnCompletion): WaggleTurnDecision;
```

## Export `./turn-policy`

Types: `dist/turn-policy.d.ts`

### Declarations from `dist/turn-policy.d.ts`

```ts
import type { WaggleAgentSlot, WaggleConfig } from './config.js';
export interface WaggleTurn {
    readonly turnNumber: number;
    readonly agentIndex: number;
    readonly agent: WaggleAgentSlot;
}
export type WaggleStopReason = 'turn-limit' | 'agreement' | 'user-stop' | 'terminal-error';
export interface WaggleTurnCompletion {
    readonly turnNumber: number;
    /** The agents agreed this turn; it stops the Waggle only while `stop.stopEarlyOnAgreement` is on. */
    readonly agreementReached?: boolean;
    readonly terminalError?: string;
}
export interface WaggleTurnDecision {
    readonly continue: boolean;
    readonly reason?: WaggleStopReason;
    readonly nextTurn?: WaggleTurn;
}
export declare function getWaggleTurnAgentIndex(turnNumber: number): 0 | 1;
export declare function getWaggleTurn(config: WaggleConfig, turnNumber: number): WaggleTurn;
export declare function decideNextWaggleTurn(config: WaggleConfig, completion: WaggleTurnCompletion): WaggleTurnDecision;
```

### Declarations from `dist/config.d.ts`

```ts
export declare const MIN_WAGGLE_MAX_TURNS = 2;
export declare const MAX_WAGGLE_MAX_TURNS = 20;
export declare const DEFAULT_WAGGLE_MAX_TURNS = 8;
export declare const DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT = true;
export declare const WAGGLE_INHERIT_MODEL = "$inherit";
export declare const WAGGLE_COLLABORATION_MODES: readonly ['sequential'];
export type WaggleCollaborationMode = (typeof WAGGLE_COLLABORATION_MODES)[number];
export declare const WAGGLE_AGENT_COLORS: readonly ['blue', 'amber', 'emerald', 'violet'];
export type WaggleAgentColor = (typeof WAGGLE_AGENT_COLORS)[number];
/**
 * The stop condition older versions stored (`stop.primary`). It only decodes now: see
 * `migrateLegacyWaggleStopConfig`.
 */
export declare const LEGACY_WAGGLE_STOP_CONDITIONS: readonly ['consensus', 'user-stop'];
export type LegacyWaggleStopCondition = (typeof LEGACY_WAGGLE_STOP_CONDITIONS)[number];
export interface WaggleAgentSlot {
    readonly label: string;
    readonly model: string;
    readonly roleDescription: string;
    readonly color: WaggleAgentColor;
}
export interface WaggleStopConfig {
    /**
     * Stop before `maxTurns` once both agents have called `waggle_agree` (or, as a conservative
     * fallback, their replies clearly agree). Off, the Waggle runs every turn.
     */
    readonly stopEarlyOnAgreement: boolean;
    /** The most turns the Waggle runs, always enforced. */
    readonly maxTurns: number;
}
export interface WaggleConfig {
    readonly mode: WaggleCollaborationMode;
    readonly agents: readonly [WaggleAgentSlot, WaggleAgentSlot];
    readonly stop: WaggleStopConfig;
}
export interface WagglePreset {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly config: WaggleConfig;
    readonly isBuiltIn: boolean;
    readonly createdAt: number;
    readonly updatedAt: number;
}
export type WaggleValidationResult<T> = {
    readonly success: true;
    readonly value: T;
} | {
    readonly success: false;
    readonly issues: readonly string[];
};
export declare function isWaggleInheritedModel(model: string): model is typeof WAGGLE_INHERIT_MODEL;
export declare function isProviderQualifiedWaggleModel(model: string): boolean;
export declare const MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 1;
export declare const MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY = 100;
/** A legacy stop condition and turn limit as the current stop config. */
export declare function waggleStopConfigFromLegacy(primary: LegacyWaggleStopCondition, maxTurnsSafety: number): WaggleStopConfig;
/**
 * Reads a stop config stored before `stopEarlyOnAgreement`: `{ primary, maxTurnsSafety }` becomes
 * `{ stopEarlyOnAgreement, maxTurns }`, `consensus` turning the flag on and `user-stop` off, and
 * the old 1 to 100 turn limit clamped into the 2 to 20 range. A value in the current shape, or a
 * legacy value that was never valid (an unknown `primary`, a turn limit outside 1 to 100), comes
 * back unchanged, so the caller's validation reports it.
 */
export declare function migrateLegacyWaggleStopConfig(value: unknown): unknown;
export declare function parseWaggleConfig(value: unknown): WaggleValidationResult<WaggleConfig>;
export declare function parseWagglePreset(value: unknown): WaggleValidationResult<WagglePreset>;
```
