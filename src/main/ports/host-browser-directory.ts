import { Context } from 'effect'

/**
 * Where the Session Host keeps the browser it downloads for its headless browser (ADR 0093): one
 * folder the Host owns under its state root, holding Playwright's browser folders and the staging
 * folder of a download in progress. The live binding reads the state root from the Host shell's
 * app paths (ADR 0090), the same folder under Electron and on Node; a test binds a folder of its own.
 */
export interface HostBrowserDirectoryShape {
  /** The folder itself; it may not exist yet. */
  readonly root: () => string
}

export class HostBrowserDirectory extends Context.Service<
  HostBrowserDirectory,
  HostBrowserDirectoryShape
>()('@openwaggle/HostBrowserDirectory') {}
