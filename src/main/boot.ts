/**
 * Entry point of every OpenWaggle process: package.json `main` names this file, so the desktop
 * app, the detached Session Host and each `openwaggle` CLI call run it before the main bundle.
 * It drops an XDG base folder the standalone Host ignores (#712), turns on V8's compile cache
 * (A-F3), answers `--version`, `--help` and usage errors itself (A-F15), launches the desktop
 * app's Session Host when it would be launched anyway (`boot/session-host-prelaunch.ts`), and
 * otherwise loads `./index.js`, which keeps its own startup order (Build identity first). Keep it
 * free of OpenWaggle runtime imports: everything it imports is compiled on every launch, before
 * the cache exists. It reads `process.env` directly for the same reason; `env.ts` would bring
 * Effect Schema into the shim.
 */
// Must be first: names dev builds' userData before the Host prelaunch reads it.
import './apply-build-identity'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { BUILD_CHANNEL } from '@shared/build-identity-runtime'
import { dropIgnoredXdgBaseFolders } from './adapters/platform/xdg-base-folder'
import {
  enableMainCompileCache,
  flushMainCompileCacheAfterLoad,
  flushMainCompileCacheOnceStarted,
  type MainCompileCache,
} from './boot/main-compile-cache'
import type { BootEnvironment } from './boot/boot-environment'
import { mainCompileCacheLocation } from './boot/main-compile-cache-location'
import { startSessionHostPrelaunch } from './boot/session-host-prelaunch'
import { answerTopLevelCliInBoot } from './boot-top-level-cli'
import { bootShell } from './desktop-shell/boot-shell'

function startCompileCache() {
  try {
    const cache: MainCompileCache | null = enableMainCompileCache(
      mainCompileCacheLocation({
        platform: process.platform,
        env: process.env,
        homeDirectory: homedir(),
        channel: BUILD_CHANNEL,
      }),
    )
    return cache
  } catch {
    return null
  }
}

// The shim's first statement, before Electron resolves a path: on Linux it would take a relative
// XDG_CONFIG_HOME as it is, where the standalone Host ignores one (#712). The imports above run
// first and resolve no path. The processes this one starts inherit the result.
dropIgnoredXdgBaseFolders(process.env, process.platform)
const bootEnvironment: BootEnvironment = process.env
const compileCache = startCompileCache()
const outcome = answerTopLevelCliInBoot({
  argv: process.argv,
  cliOutputFd: bootEnvironment.OPENWAGGLE_CLI_OUTPUT_FD,
  platform: process.platform,
})
if (outcome !== 'answered') {
  // The desktop app's Host starts now, while this process loads the main bundle.
  if (outcome === 'desktop-app') {
    startSessionHostPrelaunch({
      app: {
        isPackaged: bootShell.isPackaged(),
        getAppPath: () => bootShell.appRoot(),
        getPath: () => bootShell.userData(),
        commandLine: bootShell.commandLine,
      },
      desktopApp: true,
      environment: process.env,
      platform: process.platform,
      executablePath: process.execPath,
      homeDirectory: homedir(),
      temporaryDirectory: tmpdir,
      ...(process.getuid ? { uid: process.getuid() } : {}),
    })
  }
  createRequire(__filename)('./index.js')
  if (compileCache) {
    const schedule = (callback: () => void, delayMs: number) => setTimeout(callback, delayMs)
    // The window and the Host run for minutes: their first write waits until they are up.
    if (outcome === 'main-bundle') flushMainCompileCacheAfterLoad(compileCache, schedule)
    else flushMainCompileCacheOnceStarted(compileCache, schedule)
  }
}
