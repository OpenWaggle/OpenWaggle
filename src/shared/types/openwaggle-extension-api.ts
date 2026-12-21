import type { IpcInvokeMethod } from './ipc-api-methods'

export interface OpenWaggleExtensionApi {
  listExtensionPackages: IpcInvokeMethod<'extensions:list-packages'>
  listExtensionContributions: IpcInvokeMethod<'extensions:list-contributions'>
  proposeExtensionPackageWrite: IpcInvokeMethod<'extensions:propose-package-write'>
  applyExtensionPackageWrite: IpcInvokeMethod<'extensions:apply-package-write'>
  invokeExtension: IpcInvokeMethod<'extensions:invoke'>
  registerExtensionFrame: IpcInvokeMethod<'extensions:register-frame'>
  unregisterExtensionFrame: IpcInvokeMethod<'extensions:unregister-frame'>
  setExtensionEnabled: IpcInvokeMethod<'extensions:set-enabled'>
  setExtensionProjectDisabled: IpcInvokeMethod<'extensions:set-project-disabled'>
  installExtension: IpcInvokeMethod<'extensions:install'>
  updateExtensions: IpcInvokeMethod<'extensions:update'>
  uninstallExtension: IpcInvokeMethod<'extensions:uninstall'>
  getExtensionDirectory: IpcInvokeMethod<'extensions:directory'>
  selectExtensionInstallSource: IpcInvokeMethod<'extensions:select-install-source'>
}
