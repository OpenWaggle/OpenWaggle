---
title: "@openwaggle/pi-waggle API"
description: "Complete public API reference for @openwaggle/pi-waggle 0.3."
order: 90
section: "Packages"
kind: "reference"
---

<!-- Generated from the public declarations of @openwaggle/pi-waggle 0.3.0; content sha256 72745ad843bf43ee8706b8264342bd96edd376c8bb33b099e48a691ffae14562. -->

This reference inventories every public entry point and named export in `@openwaggle/pi-waggle` 0.3.

Pi-native Waggle commands, extension lifecycle, loop integration, state, protocol, renderers, presets, and stop policies.

## `@openwaggle/pi-waggle`

Convenience entry point for Pi-native Waggle integration.

| Export | Kind |
|--------|------|
| `appendPiWaggleModeState` | function |
| `buildEditablePreset` | function |
| `combinePiWagglePresetFiles` | function |
| `createPiWaggleExtension` | function |
| `createPiWaggleLoopHandler` | function |
| `createPiWaggleModeState` | function |
| `createPiWaggleStopPolicyState` | function |
| `createPiWaggleTurnCompletionHandlers` | function |
| `createPiWaggleTurnDetails` | function |
| `createPiWaggleTurnEndHandler` | function |
| `deletePiWaggleCustomPreset` | function |
| `disabledPiWaggleModeState` | function |
| `enabledPiWaggleModeState` | function |
| `evaluatePiWaggleStopPolicy` | function |
| `getOpenWaggleProjectSettingsPath` | function |
| `getOpenWaggleUserSettingsPath` | function |
| `getPiWaggleProjectPresetsPath` | function |
| `getPiWaggleProjectSettingsPath` | function |
| `getPiWaggleUserPresetsPath` | function |
| `getPiWaggleUserSettingsPath` | function |
| `hiddenBuiltInPresetsForUi` | function |
| `isPiWaggleRemoved` | function |
| `latestPiWaggleModeStateFromBranch` | function |
| `latestPiWaggleModeStateFromEntries` | function |
| `loadPiWagglePresetLayers` | function |
| `mergePiWagglePresetLayers` | function |
| `onPiWaggleSettledAgentEnd` | re-export |
| `parsePiWaggleCommandArgs` | function |
| `parsePiWaggleModeState` | function |
| `parsePiWaggleTurnDetails` | function |
| `PI_WAGGLE_MODE_STATE_CUSTOM_TYPE` | const |
| `PI_WAGGLE_TURN_CUSTOM_TYPE` | const |
| `PI_WAGGLE_USER_REQUEST_CUSTOM_TYPE` | const |
| `PiWaggleAgentEndHandler` | type |
| `PiWaggleCommandIntent` | type |
| `PiWaggleCustomMessage` | type |
| `PiWaggleEditablePresetScope` | type |
| `PiWaggleExtensionApi` | interface |
| `PiWaggleExtensionContext` | interface |
| `PiWaggleExtensionController` | interface |
| `PiWaggleExtensionInput` | interface |
| `PiWaggleHiddenBuiltInPreset` | interface |
| `PiWaggleLoopApi` | interface |
| `PiWaggleLoopInput` | interface |
| `PiWaggleModel` | type |
| `PiWaggleModeState` | interface |
| `PiWaggleModeStateReader` | interface |
| `PiWaggleModeStateWriter` | interface |
| `piWaggleNewerWins` | function |
| `PiWagglePresetLayers` | interface |
| `PiWagglePresetScope` | type |
| `PiWagglePresetsFileData` | interface |
| `PiWaggleRemovable` | interface |
| `piWaggleRemovals` | function |
| `PiWaggleResolvedPreset` | interface |
| `PiWaggleResolveTurnModelInput` | interface |
| `piWaggleScopeData` | function |
| `piWaggleScopeLayers` | function |
| `PiWaggleSendMessageOptions` | type |
| `piWaggleSequentialData` | function |
| `PiWaggleSettingsFields` | type |
| `PiWaggleSettingsValue` | type |
| `PiWaggleStartNextTurnInput` | interface |
| `PiWaggleStopPolicyDecision` | interface |
| `PiWaggleStopPolicyState` | interface |
| `PiWaggleTurnCompleteInput` | interface |
| `PiWaggleTurnCompletionHandlers` | interface |
| `PiWaggleTurnDecision` | interface |
| `PiWaggleTurnDetails` | interface |
| `PiWaggleTurnEndHandler` | type |
| `PiWaggleTurnMessageInput` | interface |
| `PiWaggleTurnMetadataInput` | interface |
| `PiWaggleTurnSummary` | interface |
| `PiWaggleTurnSummaryOptions` | interface |
| `PiWaggleWarn` | type |
| `presetScopeLabel` | function |
| `readPiWagglePresetsFile` | function |
| `readPiWagglePresetsFileData` | function |
| `readPiWaggleSettingsFields` | function |
| `readPiWaggleSettingsFileData` | function |
| `registerPiWaggleLoop` | function |
| `registerPiWaggleRenderers` | function |
| `resolvedPresetsForUi` | function |
| `restorePiWaggleBuiltInPreset` | function |
| `savePiWagglePreset` | function |
| `SEQUENTIAL_REMOVED_KEY` | const |
| `summarizePiWaggleTurnMessages` | function |
| `suppressPiWaggleBuiltInPreset` | function |
| `updatePiWaggleScopeFileData` | function |
| `updatePiWaggleSettingsFields` | function |
| `updatePiWaggleSettingsFileData` | function |
| `writePiWagglePresetsFile` | function |
| `writePiWagglePresetsFileData` | function |
| `writePiWaggleSettingsFileData` | function |

## `@openwaggle/pi-waggle/commands`

Pi command parsing and intent contracts.

| Export | Kind |
|--------|------|
| `parsePiWaggleCommandArgs` | function |
| `PiWaggleCommandIntent` | type |

## `@openwaggle/pi-waggle/extension`

Default Pi extension entry point and advanced loop exports.

| Export | Kind |
|--------|------|
| `createPiWaggleExtension` | function |
| `createPiWaggleLoopHandler` | function |
| `createPiWaggleTurnCompletionHandlers` | function |
| `createPiWaggleTurnEndHandler` | function |
| `default` | default export |
| `onPiWaggleSettledAgentEnd` | re-export |
| `PiWaggleAgentEndHandler` | type |
| `PiWaggleCustomMessage` | type |
| `PiWaggleExtensionApi` | interface |
| `PiWaggleExtensionContext` | interface |
| `PiWaggleExtensionController` | interface |
| `PiWaggleExtensionInput` | interface |
| `PiWaggleLoopApi` | interface |
| `PiWaggleLoopInput` | interface |
| `PiWaggleModel` | type |
| `PiWaggleResolveTurnModelInput` | interface |
| `PiWaggleSendMessageOptions` | type |
| `PiWaggleStartNextTurnInput` | interface |
| `PiWaggleTurnCompleteInput` | interface |
| `PiWaggleTurnCompletionHandlers` | interface |
| `PiWaggleTurnDecision` | interface |
| `PiWaggleTurnEndHandler` | type |
| `PiWaggleTurnMessageInput` | interface |
| `PiWaggleTurnMetadataInput` | interface |
| `registerPiWaggleLoop` | function |

## `@openwaggle/pi-waggle/loop`

Composable Pi agent-loop hooks and controllers.

| Export | Kind |
|--------|------|
| `createPiWaggleExtension` | function |
| `createPiWaggleLoopHandler` | function |
| `createPiWaggleTurnCompletionHandlers` | function |
| `createPiWaggleTurnEndHandler` | function |
| `onPiWaggleSettledAgentEnd` | re-export |
| `PiWaggleAgentEndHandler` | type |
| `PiWaggleCustomMessage` | type |
| `PiWaggleExtensionApi` | interface |
| `PiWaggleExtensionContext` | interface |
| `PiWaggleExtensionController` | interface |
| `PiWaggleExtensionInput` | interface |
| `PiWaggleLoopApi` | interface |
| `PiWaggleLoopInput` | interface |
| `PiWaggleModel` | type |
| `PiWaggleResolveTurnModelInput` | interface |
| `PiWaggleSendMessageOptions` | type |
| `PiWaggleStartNextTurnInput` | interface |
| `PiWaggleTurnCompleteInput` | interface |
| `PiWaggleTurnCompletionHandlers` | interface |
| `PiWaggleTurnDecision` | interface |
| `PiWaggleTurnEndHandler` | type |
| `PiWaggleTurnMessageInput` | interface |
| `PiWaggleTurnMetadataInput` | interface |
| `registerPiWaggleLoop` | function |

## `@openwaggle/pi-waggle/mode-state`

Pi session-backed Waggle mode state.

| Export | Kind |
|--------|------|
| `appendPiWaggleModeState` | function |
| `disabledPiWaggleModeState` | function |
| `enabledPiWaggleModeState` | function |
| `latestPiWaggleModeStateFromBranch` | function |
| `latestPiWaggleModeStateFromEntries` | function |
| `PiWaggleModeStateReader` | interface |
| `PiWaggleModeStateWriter` | interface |

## `@openwaggle/pi-waggle/preset-storage`

Pi-backed custom preset persistence.

| Export | Kind |
|--------|------|
| `combinePiWagglePresetFiles` | function |
| `getOpenWaggleProjectSettingsPath` | function |
| `getOpenWaggleUserSettingsPath` | function |
| `getPiWaggleProjectPresetsPath` | function |
| `getPiWaggleProjectSettingsPath` | function |
| `getPiWaggleUserPresetsPath` | function |
| `getPiWaggleUserSettingsPath` | function |
| `isPiWaggleRemoved` | function |
| `piWaggleNewerWins` | function |
| `PiWagglePresetsFileData` | interface |
| `PiWaggleRemovable` | interface |
| `piWaggleRemovals` | function |
| `piWaggleScopeData` | function |
| `piWaggleScopeLayers` | function |
| `piWaggleSequentialData` | function |
| `PiWaggleSettingsFields` | type |
| `PiWaggleSettingsValue` | type |
| `PiWaggleWarn` | type |
| `readPiWagglePresetsFile` | function |
| `readPiWagglePresetsFileData` | function |
| `readPiWaggleSettingsFields` | function |
| `readPiWaggleSettingsFileData` | function |
| `SEQUENTIAL_REMOVED_KEY` | const |
| `updatePiWaggleScopeFileData` | function |
| `updatePiWaggleSettingsFields` | function |
| `updatePiWaggleSettingsFileData` | function |
| `writePiWagglePresetsFile` | function |
| `writePiWagglePresetsFileData` | function |
| `writePiWaggleSettingsFileData` | function |

## `@openwaggle/pi-waggle/presets`

Pi preset selection and resolution.

| Export | Kind |
|--------|------|
| `buildEditablePreset` | function |
| `deletePiWaggleCustomPreset` | function |
| `hiddenBuiltInPresetsForUi` | function |
| `loadPiWagglePresetLayers` | function |
| `mergePiWagglePresetLayers` | function |
| `PiWaggleEditablePresetScope` | type |
| `PiWaggleHiddenBuiltInPreset` | interface |
| `PiWagglePresetLayers` | interface |
| `PiWagglePresetScope` | type |
| `PiWaggleResolvedPreset` | interface |
| `presetScopeLabel` | function |
| `resolvedPresetsForUi` | function |
| `restorePiWaggleBuiltInPreset` | function |
| `savePiWagglePreset` | function |
| `suppressPiWaggleBuiltInPreset` | function |

## `@openwaggle/pi-waggle/protocol`

Pi custom-message names, schemas, and parsing helpers.

| Export | Kind |
|--------|------|
| `createPiWaggleModeState` | function |
| `createPiWaggleTurnDetails` | function |
| `parsePiWaggleModeState` | function |
| `parsePiWaggleTurnDetails` | function |
| `PI_WAGGLE_MODE_STATE_CUSTOM_TYPE` | const |
| `PI_WAGGLE_TURN_CUSTOM_TYPE` | const |
| `PI_WAGGLE_USER_REQUEST_CUSTOM_TYPE` | const |
| `PiWaggleModeState` | interface |
| `PiWaggleTurnDetails` | interface |

## `@openwaggle/pi-waggle/renderers`

Pi-native Waggle transcript renderers.

| Export | Kind |
|--------|------|
| `registerPiWaggleRenderers` | function |

## `@openwaggle/pi-waggle/stop-policy`

Pi stop-policy integration.

| Export | Kind |
|--------|------|
| `createPiWaggleStopPolicyState` | function |
| `evaluatePiWaggleStopPolicy` | function |
| `PiWaggleStopPolicyDecision` | interface |
| `PiWaggleStopPolicyState` | interface |
| `PiWaggleTurnSummary` | interface |
| `PiWaggleTurnSummaryOptions` | interface |
| `summarizePiWaggleTurnMessages` | function |
