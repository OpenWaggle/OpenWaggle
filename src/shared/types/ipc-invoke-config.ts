/**
 * The Session Host halves of channels whose dialog or client facts stay in the desktop window
 * (ADR 0079). GUI main calls them through the Host; the renderer never does.
 */
import type { SessionHostDiagnostics } from './feedback'
import type { SyntaxResourceCatalog } from './syntax-resources'

export interface IpcConfigInvokeChannelMap {
  /** The Host's own versions and the last distinct lines of its log, for a feedback report. */
  'feedback:get-host-diagnostics': {
    args: [lineCount: number]
    return: SessionHostDiagnostics
  }
  /** The syntax resources a project keeps under `.openwaggle/`, read where the project lives. */
  'syntax-themes:list-project': {
    args: [projectPath: string]
    return: SyntaxResourceCatalog
  }
  /** A picked folder's real path, so a folder picked through a symlink keys the same project. */
  'project:canonicalize-path': {
    args: [pickedPath: string]
    return: string
  }
}
