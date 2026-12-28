/**
 * Shell invoke channels split out of ipc-invoke-integrations to keep that file under the line limit.
 */
export interface IpcShellInvokeChannelMap {
  'shell:open-external': {
    args: [url: string]
    return: undefined
  }
  'shell:fetch-favicon': {
    args: [origin: string]
    return: string | null
  }
  'shell:open-path': {
    args: [path: string]
    return: undefined
  }
  'shell:reveal-path': {
    args: [path: string]
    return: undefined
  }
}
