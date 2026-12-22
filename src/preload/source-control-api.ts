import { invoke } from './electron-transport'

/** Source control setup (ADR 0048) and the token saved per host (ADR 0098), in the Session Host. */
export const sourceControlApi = {
  getSourceControlHosts: invoke('source-control:hosts'),
  getChangeRequestOpenDestination: invoke('source-control:open-destination'),
  configureSourceControl: invoke('source-control:configure'),
  saveSourceControlHostToken: invoke('source-control:save-host-token'),
  removeSourceControlHostToken: invoke('source-control:remove-host-token'),
  refreshSourceControlStatus: invoke('source-control:refresh-status'),
}
