import { Context } from 'effect'

/**
 * Where the Session Host keeps the browser it downloads for its headless browser (ADR 0085): one
 * folder the Host owns under its state root, holding Playwright's browser folders and the staging
 * folder of a download in progress. A port so the standalone Host (ADR 0084) can bind its own
 * state root while the desktop app's Host keeps Electron's `userData`.
 */
export interface HostBrowserDirectoryShape {
  /** The folder itself; it may not exist yet. */
  readonly root: () => string
}

export class HostBrowserDirectory extends Context.Service<
  HostBrowserDirectory,
  HostBrowserDirectoryShape
>()('@openwaggle/HostBrowserDirectory') {}
