import { invoke, on } from './electron-transport'
import { memoryApi } from './memory-api'

/** Settings, Pi's tree preferences, Settings > Web search keys (ADR 0077) and Settings > Memory. */
export const settingsApi = {
  ...memoryApi,
  getSettings: invoke('settings:get'),
  updateSettings: invoke('settings:update'),
  setEnabledModels: invoke('settings:set-enabled-models'),
  onSettingsChanged: on('settings:changed'),
  getPiTreeFilterMode: invoke('pi-settings:get-tree-filter-mode'),
  setPiTreeFilterMode: invoke('pi-settings:set-tree-filter-mode'),
  getPiBranchSummarySkipPrompt: invoke('pi-settings:get-branch-summary-skip-prompt'),
  testApiKey: invoke('settings:test-api-key'),
  listWebSearchKeys: invoke('web-search:list-keys'),
  saveWebSearchKey: invoke('web-search:save-key'),
  removeWebSearchKey: invoke('web-search:remove-key'),
  listUnopenedSecrets: invoke('secrets:unopened'),
}
