/**
 * The standalone build's `openwaggle` command on Node (ADR 0095), what the install's
 * `bin/openwaggle` runs. As the Host's boot entry (`host-boot.ts`) does, it turns on V8's compile
 * cache before a bundle is compiled, then loads `cli-main.js` for a command, or `host-main.js`
 * for `openwaggle host run`, the foreground Host a service manager runs. Keep it free of
 * OpenWaggle runtime imports: everything it imports is compiled on every start, before the cache.
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { BUILD_CHANNEL } from '@shared/build-identity-runtime'
import {
  CLI_MAIN_FILE_NAME,
  HOST_MAIN_FILE_NAME,
  SESSION_HOST_SERVICE_SWITCH,
} from '../host-main-file'
import { recordEarlyQuitSignals } from './host-early-quit-signals'
import { enableMainCompileCache, flushMainCompileCacheOnceStarted } from './main-compile-cache'
import { mainCompileCacheLocation } from './main-compile-cache-location'
import { nodeEntryInvocation } from './node-entry-invocation'

/** `node cli-boot.js <arguments>`: the command's own arguments follow the runtime and the script. */
const COMMAND_ARGUMENTS_START = 2

function startCompileCache() {
  try {
    return enableMainCompileCache(
      mainCompileCacheLocation({
        platform: process.platform,
        env: process.env,
        homeDirectory: homedir(),
        channel: BUILD_CHANNEL,
      }),
    )
  } catch {
    return null
  }
}

const invocation = nodeEntryInvocation(process.argv.slice(COMMAND_ARGUMENTS_START))
if (invocation.kind === 'host-run') {
  // First: a quit signal from here on stops the Host with its own code, as in `host-boot.ts`.
  recordEarlyQuitSignals(process)
  // `host-main.js` reads its switches from the arguments after the script.
  process.argv.splice(COMMAND_ARGUMENTS_START, Infinity, `--${SESSION_HOST_SERVICE_SWITCH}`)
}
const compileCache = startCompileCache()
createRequire(__filename)(
  `./${invocation.kind === 'host-run' ? HOST_MAIN_FILE_NAME : CLI_MAIN_FILE_NAME}`,
)
if (compileCache) {
  flushMainCompileCacheOnceStarted(compileCache, (callback, delayMs) =>
    setTimeout(callback, delayMs),
  )
}
