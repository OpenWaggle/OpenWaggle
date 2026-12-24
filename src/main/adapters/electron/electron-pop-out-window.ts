import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'
import { isAutomationMode } from '../../desktop-automation-policy'
import { POP_OUT_MINIMUM_SIZE } from '../../session-pop-out-placement'
import type { PopOutWindowRequest } from '../../ports/desktop-shell/desktop-windows'
import { appWindowUrl, appWindowWebPreferences, installAppWindowPage } from './electron-app-window'
import { createBrowserWindow, revealWindow } from './electron-window-policy'

interface PopOutWindowChoices {
  /**
   * The macOS window type: a `panel` floats above other apps without taking the app in front, and
   * over full-screen apps (decision 12). The maintainer's visible run typed into its composer and
   * watched a Run stream into it with a browser in front.
   */
  readonly macWindowType: 'panel'
  /** Off, as the Browser preview's window has it, so a streaming Run keeps painting behind. */
  readonly backgroundThrottling: boolean
}

/**
 * The pop-out's window type and painting choices (`docs/specs/session-pop-out.md`, "Spike
 * results"). Each one is set here and nowhere else.
 */
const POP_OUT_WINDOW_CHOICES: PopOutWindowChoices = {
  macWindowType: 'panel',
  backgroundThrottling: false,
}
const TRAFFIC_LIGHT_X = 16
const TRAFFIC_LIGHT_Y = 16
/** Presentation only: the startup frame reads it. The role comes from the renderer argument. */
const POP_OUT_QUERY = 'window=pop-out'

/** `#/sessions/<id>` at the branch and node the main window showed. */
function popOutHash(request: PopOutWindowRequest) {
  const search = new URLSearchParams()
  if (request.branchId !== undefined) search.set('branch', request.branchId)
  if (request.nodeId !== undefined) search.set('node', request.nodeId)
  const query = search.toString()
  return `/sessions/${encodeURIComponent(request.sessionId)}${query === '' ? '' : `?${query}`}`
}

/** Stays above other apps, on every desktop and, on macOS, over full-screen apps (decision 12). */
function stackingOptions(platform: NodeJS.Platform) {
  const macWindowType = platform === 'darwin' ? POP_OUT_WINDOW_CHOICES.macWindowType : null
  const options: BrowserWindowConstructorOptions = {
    alwaysOnTop: true,
    fullscreenable: false,
    ...(macWindowType === null ? {} : { type: macWindowType }),
  }
  return options
}

/**
 * Keeps the pop-out on top and on every desktop. Windows has no desktops an app can follow; on
 * macOS it also shows over full-screen apps without turning the app into a background app.
 */
function keepAbove(window: BrowserWindow, platform: NodeJS.Platform) {
  window.setAlwaysOnTop(true, platform === 'darwin' ? 'floating' : 'normal')
  if (platform === 'win32') return
  window.setVisibleOnAllWorkspaces(
    true,
    platform === 'darwin' ? { visibleOnFullScreen: true, skipTransformProcessType: true } : {},
  )
}

/**
 * A Session pop-out: a second app window that shows one Session's chat above other apps. On
 * Wayland Electron cannot keep a window on top; the calls are made anyway and it is an ordinary
 * window there (decision 14).
 */
export function createPopOutWindow(request: PopOutWindowRequest) {
  const platform = process.platform
  const window = createBrowserWindow({
    ...request.bounds,
    minWidth: POP_OUT_MINIMUM_SIZE.width,
    minHeight: POP_OUT_MINIMUM_SIZE.height,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: TRAFFIC_LIGHT_X, y: TRAFFIC_LIGHT_Y },
    backgroundColor: request.backgroundColor,
    icon: request.appIconPath,
    ...stackingOptions(platform),
    webPreferences: {
      ...appWindowWebPreferences({ kind: 'pop-out', sessionId: request.sessionId }),
      backgroundThrottling: POP_OUT_WINDOW_CHOICES.backgroundThrottling,
    },
  })
  keepAbove(window, platform)
  installAppWindowPage(window, { openLink: request.openLink })
  // It takes focus when it opens, with the caret in the composer ("Details filled in" 4). Once: a
  // reload of a window that floats over other apps must not take focus from them again.
  window.once('ready-to-show', () => {
    if (isAutomationMode()) return
    revealWindow(window)
  })
  void window.loadURL(appWindowUrl({ query: POP_OUT_QUERY, hash: popOutHash(request) }))
  return window
}
