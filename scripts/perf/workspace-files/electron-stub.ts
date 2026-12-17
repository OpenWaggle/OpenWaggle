/**
 * What the workspace files benchmark bundles in place of Electron: the adapters it loads import
 * Electron for operations the benchmark never calls (revealing a file, trashing an entry).
 */
function unavailable() {
  throw new Error('Electron is not available in the workspace files benchmark')
}

const stub = new Proxy({}, { get: () => unavailable })

export const app = stub
export const shell = stub
export const BrowserWindow = stub
export const dialog = stub
export const nativeImage = stub
export const nativeTheme = stub
export const ipcMain = stub
export const screen = stub
export const session = stub
export const webContents = stub
export const clipboard = stub
export const Menu = stub
export const Notification = stub
export const safeStorage = stub
export const powerMonitor = stub
export const protocol = stub
export const systemPreferences = stub
export const net = stub
export const utilityProcess = stub
export const crashReporter = stub
export const autoUpdater = stub
export const contentTracing = stub
export const desktopCapturer = stub
export const globalShortcut = stub
export const inAppPurchase = stub
export const MessageChannelMain = stub
export const nativeImageFromPath = stub
export const powerSaveBlocker = stub
export const pushNotifications = stub
export const Tray = stub
export const TouchBar = stub
export const WebContentsView = stub
export const BaseWindow = stub
export const View = stub
export const ShareMenu = stub
export const shellOpenExternal = stub
export const webFrameMain = stub
export default stub
