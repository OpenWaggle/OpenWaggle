import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_35_CONFIG_CHANNELS,
  MACHINE_V1_CONFIG_CHANNELS,
} from '@shared/types/host-ui-machine-channels/config'
import * as Effect from 'effect/Effect'
import { manageAccessProfilesOperation } from './access-profile-operation'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount } from './host-ui-operation-validation'
import {
  deleteWagglePresetOperation,
  getBranchSummarySkipPromptOperation,
  getTreeFilterModeOperation,
  listWagglePresetsOperation,
  saveWagglePresetOperation,
  setTreeFilterModeOperation,
} from './pi-config-operations'
import { listProjectAuthorizationGrantsOperation } from './project-authorization-grant-operation'
import { canonicalizeProjectPathOperation } from './project-path-canonicalization-operation'
import {
  getEffectiveAgentsOperation,
  getStandardsStatusOperation,
} from './project-standards-operation'
import { listProjectSyntaxResourcesOperation } from './project-syntax-resources-operation'
import { getSessionHostDiagnosticsOperation } from './session-host-diagnostics-operation'
import {
  getUsageCostLayoutOperation,
  getUsageCostSessionsOperation,
  getUsageCostViewOperation,
} from './usage-cost-operations'

/** Pi and project configuration in the Session Host (ADR 0079, package G). */
export const isHostUiConfigChannel = areaChannelGuard(HOST_UI_REVISION_35_CONFIG_CHANNELS)
export const isConfigMachineChannel = areaChannelGuard(MACHINE_V1_CONFIG_CHANNELS)

/** A channel whose last argument, often a project path, may be left out. */
function withOptionalLast<A, E, R>(
  args: readonly unknown[],
  required: number,
  operation: (...inputs: readonly unknown[]) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, required, required + 1)
    return yield* operation(...args)
  })
}

export function dispatchHostUiConfigOperation(
  channel: (typeof HOST_UI_REVISION_35_CONFIG_CHANNELS)[number],
  args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return match(channel)
    .with('waggle-presets:list', () =>
      withOptionalLast(args, 0, (projectPath) => listWagglePresetsOperation(projectPath)),
    )
    .with('waggle-presets:save', () =>
      withOptionalLast(args, 1, (preset, projectPath) =>
        saveWagglePresetOperation(preset, projectPath),
      ),
    )
    .with('waggle-presets:delete', () =>
      withOptionalLast(args, 1, (id, projectPath) => deleteWagglePresetOperation(id, projectPath)),
    )
    .with('pi-settings:get-tree-filter-mode', () =>
      withOptionalLast(args, 0, (projectPath) => getTreeFilterModeOperation(projectPath)),
    )
    .with('pi-settings:set-tree-filter-mode', () =>
      withOptionalLast(args, 1, (mode, projectPath) =>
        setTreeFilterModeOperation(mode, projectPath),
      ),
    )
    .with('pi-settings:get-branch-summary-skip-prompt', () =>
      withOptionalLast(args, 0, (projectPath) => getBranchSummarySkipPromptOperation(projectPath)),
    )
    .with('standards:get-status', () => oneInput(args, getStandardsStatusOperation))
    .with('standards:get-effective-agents', () =>
      withOptionalLast(args, 1, (projectPath, targetPath) =>
        getEffectiveAgentsOperation(projectPath, targetPath),
      ),
    )
    .with('authorization-grants:list', () =>
      oneInput(args, listProjectAuthorizationGrantsOperation),
    )
    .with('usage-cost:get-view', () => oneInput(args, getUsageCostViewOperation))
    .with('usage-cost:get-sessions', () => oneInput(args, getUsageCostSessionsOperation))
    .with('usage-cost:get-layout', () => oneInput(args, getUsageCostLayoutOperation))
    .with('access-profiles:manage', () => oneInput(args, manageAccessProfilesOperation))
    .with('feedback:get-host-diagnostics', () => oneInput(args, getSessionHostDiagnosticsOperation))
    .with('syntax-themes:list-project', () => oneInput(args, listProjectSyntaxResourcesOperation))
    .with('project:canonicalize-path', () => oneInput(args, canonicalizeProjectPathOperation))
    .exhaustive()
}

export function dispatchConfigMachineOperation(
  channel: (typeof MACHINE_V1_CONFIG_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostMachineDispatchContext,
) {
  return unroutedAreaChannel(channel)
}
