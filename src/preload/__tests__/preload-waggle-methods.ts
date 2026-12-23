import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The Waggle presets, and Parallel Waggle's Lineups, defaults and groups (ADR 0100). */
export const PRELOAD_WAGGLE_METHODS = [
  'listWagglePresets',
  'saveWagglePreset',
  'deleteWagglePreset',
  'listLineups',
  'saveLineup',
  'deleteLineup',
  'getParallelWaggleDefaults',
  'setParallelWaggleDefaults',
  'listParallelWaggleGroups',
  'getParallelWaggleGroup',
  'createParallelWaggleGroup',
  'addParallelWaggleAttempt',
  'startParallelWaggleFusion',
  'keepParallelWaggleMember',
  'archiveParallelWaggleGroup',
  'detachParallelWaggleMember',
  'retryParallelWaggleAttempt',
  'renameParallelWaggleGroup',
] as const satisfies readonly (keyof OpenWaggleApi)[]
