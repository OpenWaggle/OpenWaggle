import { appLifecycle } from './desktop-shell/app-lifecycle'
import { desktopMenus } from './desktop-shell/desktop-menus'
import type { ShellMenuItem } from './ports/desktop-shell/menus'
import { restartSessionHostFromMenu } from './session-host/gui-session-host-restart-entry'

/**
 * Restart Session Host (ADR 0109), in a group of its own above Hide. Its ellipsis says it can ask
 * first: with active Runs it asks whether to stop them. Packaged Windows and Linux have no app
 * menu, so there it is only in Settings > General.
 */
export const RESTART_SESSION_HOST_MENU_LABEL = 'Restart Session Host…'

function buildDevViewMenu() {
  if (appLifecycle.isPackaged()) {
    return [] satisfies ShellMenuItem[]
  }

  return [
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        {
          role: 'toggleDevTools',
          accelerator: 'CommandOrControl+Alt+I',
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ] satisfies ShellMenuItem[]
}

export function configureApplicationMenu(
  appName: string,
  enabled = true,
  platform: NodeJS.Platform = process.platform,
) {
  if (!enabled) {
    desktopMenus.setApplicationMenu(null)
    return
  }
  const devViewMenu = buildDevViewMenu()
  if (platform === 'darwin') {
    desktopMenus.setApplicationMenu([
      {
        label: appName,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { label: RESTART_SESSION_HOST_MENU_LABEL, click: restartSessionHostFromMenu },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      ...devViewMenu,
    ])
    return
  }

  desktopMenus.setApplicationMenu(devViewMenu.length > 0 ? devViewMenu : null)
}
