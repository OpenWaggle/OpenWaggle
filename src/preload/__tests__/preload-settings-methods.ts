import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The Settings methods of the preload bridge, with Settings > Web search keys (ADR 0076). */
export const PRELOAD_SETTINGS_METHODS = [
  'getSettings',
  'updateSettings',
  'setEnabledModels',
  'getPiTreeFilterMode',
  'setPiTreeFilterMode',
  'getPiBranchSummarySkipPrompt',
  'testApiKey',
  'listWebSearchKeys',
  'saveWebSearchKey',
  'removeWebSearchKey',
] as const satisfies readonly (keyof OpenWaggleApi)[]
