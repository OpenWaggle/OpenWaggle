import type { ExtensionDirectoryInput, ExtensionDirectoryView } from './extension-directory'
import type { ExtensionFolderDialogWindowRequest } from './extension-frame'
import type {
  ExtensionInstallInput,
  ExtensionInstallResult,
  ExtensionListInstalledInput,
  ExtensionListInstalledResult,
  ExtensionUninstallInput,
  ExtensionUninstallResult,
  ExtensionUpdateInput,
  ExtensionUpdateResult,
} from './extension-install'

/** Installing extensions from npm, git, a zip or a folder (issue #671, Host UI revision 39). */
export interface IpcExtensionInstallInvokeChannelMap {
  'extensions:install': {
    args: [input: ExtensionInstallInput]
    return: ExtensionInstallResult
  }
  'extensions:update': {
    args: [input: ExtensionUpdateInput]
    return: ExtensionUpdateResult
  }
  'extensions:uninstall': {
    args: [input: ExtensionUninstallInput]
    return: ExtensionUninstallResult
  }
  'extensions:list-installed': {
    args: [input: ExtensionListInstalledInput]
    return: ExtensionListInstalledResult
  }
  /** The window's file dialog for the install box's Zip… and Folder… buttons. */
  'extensions:select-install-source': {
    args: [kind: 'zip' | 'folder']
    return: string | null
  }
  /**
   * The window's folder dialog for an extension frame's `openWaggle.actions.chooseFolder`: the
   * chosen folder, or null when the person cancels or automation blocks the dialog.
   */
  'extensions:choose-folder': {
    args: [request: ExtensionFolderDialogWindowRequest]
    return: string | null
  }
  /** Browse's extension list, from openwaggle.ai or the copies kept for offline use. */
  'extensions:directory': {
    args: [input: ExtensionDirectoryInput]
    return: ExtensionDirectoryView
  }
}
