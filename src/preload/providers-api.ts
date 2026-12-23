import { invoke } from './electron-transport'

/** Pi's provider catalog and usage: the Session Summary's Usage section (#511) and Usage & Cost. */
export const providersApi = {
  getProviderModels: invoke('providers:get-models'),
  getProviderUsage: invoke('providers:get-usage'),
  getUsageCostView: invoke('usage-cost:get-view'),
  getUsageCostLayout: invoke('usage-cost:get-layout'),
  getUsageCostSessions: invoke('usage-cost:get-sessions'),
}
