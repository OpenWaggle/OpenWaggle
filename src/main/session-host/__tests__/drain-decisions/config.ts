import type {
  HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS,
  HOST_UI_REVISION_35_CONFIG_SETTLING_CHANNELS,
} from '@shared/types/host-ui-machine-channels/config'
import type { DrainDecisions } from './drain-decisions'

/** Package G decides each of its read-only and settling channels here. */
export const CONFIG_DRAIN_DECISIONS = {
  // Small files on the Host's disk: presets and Pi settings.json, AGENTS.md, the project config.
  'waggle-presets:list': 'admitted',
  'pi-settings:get-tree-filter-mode': 'admitted',
  'pi-settings:get-branch-summary-skip-prompt': 'admitted',
  'standards:get-status': 'admitted',
  'standards:get-effective-agents': 'admitted',
  'authorization-grants:list': 'admitted',
  // The Host's versions and the tail of its own log.
  'feedback:get-host-diagnostics': 'admitted',
  // The project's syntax resource files, parsed without running anything.
  'syntax-themes:list-project': 'admitted',
  // One realpath call.
  'project:canonicalize-path': 'admitted',
  // Scan every Pi session file of the chosen range, which can take minutes on a long history.
  'usage-cost:get-view': 'refused',
  'usage-cost:get-sessions': 'refused',
  'usage-cost:get-layout': 'refused',
  // One short write to the presets file or Pi's settings.json; nothing keeps running after it.
  'waggle-presets:save': 'settles',
  'waggle-presets:delete': 'settles',
  'pi-settings:set-tree-filter-mode': 'settles',
} as const satisfies DrainDecisions<
  typeof HOST_UI_REVISION_35_CONFIG_READ_ONLY_CHANNELS,
  typeof HOST_UI_REVISION_35_CONFIG_SETTLING_CHANNELS
>
