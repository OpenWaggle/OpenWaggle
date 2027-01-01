import type { ProjectIconResult } from './project-icon'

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
  /**
   * The image that stands for a project: an icon found in its folder, else its Git host owner's
   * avatar when Settings allows it, else `none`, and the renderer draws a monogram.
   */
  'project-icon:get': {
    args: [projectPath: string]
    return: ProjectIconResult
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
