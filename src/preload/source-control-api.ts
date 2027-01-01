import { scopedInvoke } from './electron-transport'

const sourceControl = scopedInvoke('source-control:')

/** Source control setup (ADR 0048) and the token saved per host (ADR 0098), in the Session Host. */
export const sourceControlApi = {
  getSourceControlHosts: sourceControl('hosts'),
  getChangeRequestOpenDestination: sourceControl('open-destination'),
  configureSourceControl: sourceControl('configure'),
  saveSourceControlHostToken: sourceControl('save-host-token'),
  removeSourceControlHostToken: sourceControl('remove-host-token'),
  refreshSourceControlStatus: sourceControl('refresh-status'),
  publishRepository: sourceControl('publish-repository'),
}
