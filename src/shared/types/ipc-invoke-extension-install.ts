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
}
