/**
 * The Session Host's boot entry (ADR 0090), what every Host launch runs: the desktop app's
 * Electron as Node, the AppImage launcher, the CLI and a standalone Host on Node. As the desktop
 * app's boot shim (`src/main/boot.ts`) does, it turns on V8's compile cache before the Host bundle
 * (`host-main.js`, about 10 MB) is compiled, then loads it; a Host started from `host-main.js`
 * itself compiles the bundle from source on every start, which made the Host answer about 200 ms
 * later than an Electron Host through the shim (Performance Gate, PR #640).
 *
 * The cache is the desktop app's (`mainCompileCacheLocation`): per user and Build channel,
 * `OPENWAGGLE_COMPILE_CACHE_DIR` moves it, `OPENWAGGLE_DISABLE_COMPILE_CACHE=1` turns it off, and
 * an AppImage skips it, since its mount moves on every start. Node keys the folder inside it by
 * version and V8 flags, so the Host's `--expose-gc` keeps a folder of its own. Keep it free of
 * OpenWaggle runtime imports: everything it imports is compiled on every start, before the cache.
 * It listens for quit signals before anything else (`host-early-quit-signals.ts`).
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { BUILD_CHANNEL } from '@shared/build-identity-runtime'
import {
  enableMainCompileCache,
  flushMainCompileCacheOnceStarted,
  type MainCompileCache,
} from './main-compile-cache'
import { mainCompileCacheLocation } from './main-compile-cache-location'
import { HOST_MAIN_FILE_NAME } from '../host-main-file'
import { recordEarlyQuitSignals } from './host-early-quit-signals'

// First: a quit signal from here on stops the Host with its own code, not Node's default action.
recordEarlyQuitSignals(process)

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

const compileCache = startCompileCache()
createRequire(__filename)(`./${HOST_MAIN_FILE_NAME}`)
// The Host runs for minutes: its first write waits until it is up.
if (compileCache) {
  flushMainCompileCacheOnceStarted(compileCache, (callback, delayMs) =>
    setTimeout(callback, delayMs),
  )
}
