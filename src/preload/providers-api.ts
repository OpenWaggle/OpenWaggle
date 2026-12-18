import { invoke } from './electron-transport'

/** Pi's provider catalog, and the Session Summary's Usage section (#511), both from the Host. */
export const providersApi = {
  getProviderModels: invoke('providers:get-models'),
  getProviderUsage: invoke('providers:get-usage'),
}
