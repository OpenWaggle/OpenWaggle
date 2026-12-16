import { platformPath } from '../../platform/platform-services'
import { homeDirectory } from '../platform/platform-info'
import { homeDirectoryRendererArguments } from '@shared/home-directory-argument'
import { type WindowRole, windowRoleRendererArguments } from '@shared/window-role-argument'
import { app, type BrowserWindow, type Input } from 'electron'
import { isAutomationMode } from '../../desktop-automation-policy'
import { errorReportingRendererArguments } from '../../error-reporting'
import { isTrustedRendererDocument } from '../../renderer-document-trust'
import {
  devRendererUrl,
  INDEX_HTML,
  isTrustedRendererRequest,
  RENDERER_PROTOCOL_ORIGIN,
  rendererUrlWithAutomationIdentity,
} from '../../renderer-protocol'
import {
  assertSecureWebPreferences,
  installCspHeaders,
  SECURE_WEB_PREFERENCES,
} from '../../security/web-security-policy'

/**
 * What every window that loads the app's own page shares, the main window and a Session pop-out
 * alike: the secure web preferences and the preload, the renderer arguments, the content security
 * policy, where links and navigations go, media permissions and the DevTools shortcut.
 */

const DEVTOOLS_SHORTCUT_CODE = 'KeyI'
const MEDIA_PERMISSIONS = new Set(['media', 'microphone'])

function isDevToolsShortcut(input: Input) {
  return (
    input.type === 'keyDown' &&
    input.code === DEVTOOLS_SHORTCUT_CODE &&
    ((input.meta && input.alt) || (input.control && input.shift))
  )
}

/** Unpackaged builds toggle DevTools with Cmd+Alt+I or Ctrl+Shift+I. */
function installDevToolsShortcut(window: BrowserWindow) {
  if (app.isPackaged) return
  window.webContents.on('before-input-event', (event, input) => {
    if (!isDevToolsShortcut(input)) return
    event.preventDefault()
    if (window.webContents.isDevToolsOpened()) {
      window.webContents.closeDevTools()
      return
    }
    window.webContents.openDevTools({ mode: 'undocked' })
  })
}

/**
 * The web preferences of an app window with `role`. The renderer arguments tell the preload to
 * expose the error-report bridge (empty unless this process reports errors), the home directory
 * display paths shorten to `~` (`window.api.getHomeDirectory()`) and the window's role
 * (`window.api.getWindowRole()`).
 */
export function appWindowWebPreferences(role: WindowRole) {
  const webPreferences = {
    preload: platformPath().join(__dirname, '../preload/index.js'),
    additionalArguments: [
      ...errorReportingRendererArguments(),
      ...homeDirectoryRendererArguments(homeDirectory()),
      ...windowRoleRendererArguments(role),
    ],
    ...SECURE_WEB_PREFERENCES,
  }
  assertSecureWebPreferences(webPreferences)
  return webPreferences
}

/**
 * The app's page for a window: the dev server or the renderer protocol, with the automation
 * identity an automated QA run checks. `query` and `hash` are the window's own.
 */
export function appWindowUrl(input: { readonly query?: string; readonly hash?: string } = {}) {
  const base = devRendererUrl() ?? `${RENDERER_PROTOCOL_ORIGIN}/${INDEX_HTML}`
  if (input.query === undefined && input.hash === undefined) {
    return rendererUrlWithAutomationIdentity(base)
  }
  const url = new URL(rendererUrlWithAutomationIdentity(base))
  for (const [key, value] of new URLSearchParams(input.query ?? '')) {
    url.searchParams.set(key, value)
  }
  if (input.hash !== undefined) url.hash = input.hash
  return url.toString()
}

/**
 * Installs what an app window's page shares. The window never follows a link or a navigation
 * away from the app's own documents: `openLink` decides where it goes.
 */
export function installAppWindowPage(
  window: BrowserWindow,
  input: { readonly openLink: (url: string) => void },
) {
  installCspHeaders(window.webContents.session)
  if (!isAutomationMode()) installDevToolsShortcut(window)
  window.webContents.setWindowOpenHandler((details) => {
    input.openLink(details.url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (isTrustedRendererDocument(url)) return
    event.preventDefault()
    input.openLink(url)
  })
  window.webContents.session.setPermissionCheckHandler(
    (_webContents, permission, requestingOrigin) => {
      if (isAutomationMode()) return false
      return MEDIA_PERMISSIONS.has(permission) && isTrustedRendererRequest(requestingOrigin)
    },
  )
  window.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      if (isAutomationMode()) {
        callback(false)
        return
      }
      callback(MEDIA_PERMISSIONS.has(permission) && isTrustedRendererRequest(details.requestingUrl))
    },
  )
}
