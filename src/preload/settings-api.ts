import { invoke } from './electron-transport'

/** Settings, Pi's tree preferences, and Settings > Web search keys (ADR 0076). */
export const settingsApi = {
  getSettings: invoke('settings:get'),
  updateSettings: invoke('settings:update'),
  setEnabledModels: invoke('settings:set-enabled-models'),
  getPiTreeFilterMode: invoke('pi-settings:get-tree-filter-mode'),
  setPiTreeFilterMode: invoke('pi-settings:set-tree-filter-mode'),
  getPiBranchSummarySkipPrompt: invoke('pi-settings:get-branch-summary-skip-prompt'),
  testApiKey: invoke('settings:test-api-key'),
  listWebSearchKeys: invoke('web-search:list-keys'),
  saveWebSearchKey: invoke('web-search:save-key'),
  removeWebSearchKey: invoke('web-search:remove-key'),
}
