import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/**
 * The Settings methods of the preload bridge, with Settings > Web search keys (ADR 0077) and
 * Settings > Connections > Network proxy (ADR 0107).
 */
export const PRELOAD_SETTINGS_METHODS = [
  'getSettings',
  'updateSettings',
  'setEnabledModels',
  'onSettingsChanged',
  'getPiTreeFilterMode',
  'setPiTreeFilterMode',
  'getPiBranchSummarySkipPrompt',
  'testApiKey',
  'listWebSearchKeys',
  'saveWebSearchKey',
  'removeWebSearchKey',
  'listUnopenedSecrets',
  'getNetworkProxy',
  'saveNetworkProxy',
] as const satisfies readonly (keyof OpenWaggleApi)[]
