import { Effect, Layer } from 'effect'
import * as Path from 'effect/Path'
import { appPaths } from '../../host-shell/app-paths'
import { HostBrowserDirectory } from '../../ports/host-browser-directory'
import { HOST_BROWSER_DIRECTORY_NAME } from './host-browser-install-paths'

/**
 * The Host keeps its browser under its state root (`userData`), read through the Host shell's app
 * paths: Electron's `userData` in a Host the desktop app runs, the state root `host-main.ts` binds
 * in a Host on Node (ADR 0090). Both resolve the same folder, so the browser is downloaded once.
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
