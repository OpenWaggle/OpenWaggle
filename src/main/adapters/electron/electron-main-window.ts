import { isAutomationMode } from '../../desktop-automation-policy'
import type { MainWindowRequest } from '../../ports/desktop-shell/desktop-windows'
import { appWindowUrl, appWindowWebPreferences, installAppWindowPage } from './electron-app-window'
import { createBrowserWindow, focusWindow, revealWindow } from './electron-window-policy'

const WIDTH = 1200
const HEIGHT = 800
const MIN_WIDTH = 800
const MIN_HEIGHT = 600
const TRAFFIC_LIGHT_X = 16
const TRAFFIC_LIGHT_Y = 16

export function createMainWindow(input: MainWindowRequest) {
  const mainWindow = createBrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: TRAFFIC_LIGHT_X, y: TRAFFIC_LIGHT_Y },
    backgroundColor: input.backgroundColor,
    icon: input.appIconPath,
    webPreferences: appWindowWebPreferences({ kind: 'main' }),
  })
  installAppWindowPage(mainWindow, { openLink: input.openLink })

  // Only the window's first showing comes in front of the app the user is in, as the pop-out's.
  let comesForward = input.comesForward === true
  mainWindow.on('ready-to-show', () => {
    input.startupMark('window-ready-to-show')
    if (isAutomationMode()) return
    if (comesForward) focusWindow(mainWindow)
    else revealWindow(mainWindow)
    comesForward = false
    input.startupMark('window-shown')
  })
  mainWindow.webContents.once('dom-ready', () => input.startupMark('renderer-dom-ready'))
  mainWindow.webContents.once('did-finish-load', () =>
    input.startupMark('renderer-did-finish-load'),
  )
  mainWindow.on('enter-full-screen', () => {
    mainWindow.webContents.send('window:fullscreen-changed', true)
  })
  mainWindow.on('leave-full-screen', () => {
    mainWindow.webContents.send('window:fullscreen-changed', false)
  })

  input.startupMark('renderer-load-start')
  void mainWindow.loadURL(appWindowUrl())
  return mainWindow
}
