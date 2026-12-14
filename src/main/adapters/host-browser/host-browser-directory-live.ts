import { Effect, Layer } from 'effect'
import * as Path from 'effect/Path'
import { appPaths } from '../../desktop-shell/app-paths'
import { HostBrowserDirectory } from '../../ports/host-browser-directory'
import { HOST_BROWSER_DIRECTORY_NAME } from './host-browser-install-paths'

/**
 * The desktop app's Host keeps its browser under Electron's `userData`, the Host state root that
 * Host and window share today. The standalone Host (ADR 0084) binds its own state root here.
 */
export const HostBrowserDirectoryLive = Layer.effect(
  HostBrowserDirectory,
  Effect.gen(function* () {
    const path = yield* Path.Path
    return HostBrowserDirectory.of({
      root: () => path.join(appPaths.userData(), HOST_BROWSER_DIRECTORY_NAME),
    })
  }),
)
