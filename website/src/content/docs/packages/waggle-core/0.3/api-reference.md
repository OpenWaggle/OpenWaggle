---
title: "@openwaggle/waggle-core API"
description: "Complete public API reference for @openwaggle/waggle-core 0.3."
order: 90
section: "Packages"
kind: "reference"
---

<!-- Generated from the public declarations of @openwaggle/waggle-core 0.3.0; content sha256 578df4668c2d80e4d76f27a3d95de48ed9e51e42a52e0dbf5c474e1d10ea81e8. -->

This reference inventories every public entry point and named export in `@openwaggle/waggle-core` 0.3.

Runtime-neutral Waggle configuration, prompts, state, presets, consensus, events, and turn-policy contracts.

## `@openwaggle/waggle-core`

Convenience entry point for the complete runtime-neutral Waggle policy API.

| Export | Kind |
|--------|------|
| `buildWaggleTurnPrompt` | function |
| `BuildWaggleTurnPromptInput` | interface |
| `BUILT_IN_WAGGLE_PRESETS` | const |
| `checkConsensus` | function |
| `completeWaggleTurn` | function |
| `createWaggleAgreementState` | function |
| `decideNextWaggleTurn` | function |
| `DEFAULT_WAGGLE_MAX_TURNS` | const |
| `DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT` | const |
| `evaluateConsensus` | function |
| `getWaggleTurn` | function |
| `getWaggleTurnAgentIndex` | function |
| `isProviderQualifiedWaggleModel` | function |
| `isWaggleInheritedModel` | function |
| `LEGACY_WAGGLE_STOP_CONDITIONS` | const |
| `LegacyWaggleStopCondition` | type |
| `MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY` | const |
| `MAX_WAGGLE_MAX_TURNS` | const |
| `mergeWagglePresets` | function |
| `metadataForWaggleTurn` | function |
| `migrateLegacyWaggleStopConfig` | function |
| `MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY` | const |
| `MIN_WAGGLE_MAX_TURNS` | const |
| `parseWaggleConfig` | function |
| `parseWagglePreset` | function |
| `recordWaggleAgreementTurn` | function |
| `startWaggleRun` | function |
| `WAGGLE_AGENT_COLORS` | const |
| `WAGGLE_AGREE_TOOL_NAME` | const |
| `WAGGLE_CHANGE_TOOL_NAMES` | const |
| `WAGGLE_COLLABORATION_MODES` | const |
| `WAGGLE_INHERIT_MODEL` | const |
| `WaggleAgentColor` | type |
| `WaggleAgentSlot` | interface |
| `WaggleAgreementState` | interface |
| `WaggleAgreementTurn` | interface |
| `WaggleAgreementUpdate` | interface |
| `WaggleCollaborationMode` | type |
| `WaggleConfig` | interface |
| `WaggleConsensusCheckResult` | interface |
| `WaggleConsensusSignal` | interface |
| `WaggleEngineEvent` | type |
| `WagglePreset` | interface |
| `WaggleRunState` | interface |
| `WaggleRunStatus` | type |
| `WaggleStopConfig` | interface |
| `waggleStopConfigFromLegacy` | function |
| `WaggleStopReason` | type |
| `WaggleTurn` | interface |
| `WaggleTurnCompletion` | interface |
| `WaggleTurnDecision` | interface |
| `WaggleTurnMetadata` | interface |
| `WaggleValidationResult` | type |

## `@openwaggle/waggle-core/config`

Configuration, validation, model, agent, and safety-limit contracts.

| Export | Kind |
|--------|------|
| `DEFAULT_WAGGLE_MAX_TURNS` | const |
| `DEFAULT_WAGGLE_STOP_EARLY_ON_AGREEMENT` | const |
| `isProviderQualifiedWaggleModel` | function |
| `isWaggleInheritedModel` | function |
| `LEGACY_WAGGLE_STOP_CONDITIONS` | const |
| `LegacyWaggleStopCondition` | type |
| `MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY` | const |
| `MAX_WAGGLE_MAX_TURNS` | const |
| `migrateLegacyWaggleStopConfig` | function |
| `MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY` | const |
| `MIN_WAGGLE_MAX_TURNS` | const |
| `parseWaggleConfig` | function |
| `parseWagglePreset` | function |
| `WAGGLE_AGENT_COLORS` | const |
| `WAGGLE_COLLABORATION_MODES` | const |
| `WAGGLE_INHERIT_MODEL` | const |
| `WaggleAgentColor` | type |
| `WaggleAgentSlot` | interface |
| `WaggleCollaborationMode` | type |
| `WaggleConfig` | interface |
| `WagglePreset` | interface |
| `WaggleStopConfig` | interface |
| `waggleStopConfigFromLegacy` | function |
| `WaggleValidationResult` | type |

## `@openwaggle/waggle-core/consensus`

Consensus signals and convergence evaluation.

| Export | Kind |
|--------|------|
| `checkConsensus` | function |
| `evaluateConsensus` | function |
| `WaggleConsensusCheckResult` | interface |
| `WaggleConsensusSignal` | interface |

## `@openwaggle/waggle-core/events`

Runtime-neutral collaboration event metadata.

| Export | Kind |
|--------|------|
| `metadataForWaggleTurn` | function |
| `WaggleEngineEvent` | type |
| `WaggleTurnMetadata` | interface |

## `@openwaggle/waggle-core/presets`

Built-in preset definitions and preset composition.

| Export | Kind |
|--------|------|
| `BUILT_IN_WAGGLE_PRESETS` | const |
| `mergeWagglePresets` | function |

## `@openwaggle/waggle-core/prompts`

Prompt builders for collaborative turns.

| Export | Kind |
|--------|------|
| `buildWaggleTurnPrompt` | function |
| `BuildWaggleTurnPromptInput` | interface |

## `@openwaggle/waggle-core/state`

Serializable Waggle state helpers.

| Export | Kind |
|--------|------|
| `completeWaggleTurn` | function |
| `startWaggleRun` | function |
| `WaggleRunState` | interface |
| `WaggleRunStatus` | type |

## `@openwaggle/waggle-core/turn-policy`

Turn ownership, continuation, and stopping decisions.

| Export | Kind |
|--------|------|
| `decideNextWaggleTurn` | function |
| `getWaggleTurn` | function |
| `getWaggleTurnAgentIndex` | function |
| `WaggleStopReason` | type |
| `WaggleTurn` | interface |
| `WaggleTurnCompletion` | interface |
| `WaggleTurnDecision` | interface |
