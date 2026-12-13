/**
 * `undici` in the main bundle: the main build resolves Pi's import of it here
 * (scripts/vite/undici-lazy-module.ts), so the bundle holds no undici. Pi imports it in
 * `core/http-dispatcher.js`, whose constants and pure functions its settings manager imports when
 * Pi loads; the classes and functions below are used only by `configureHttpDispatcher()`, which
 * only Pi's own entry points call (its CLI, RPC entry and interactive mode). Each loads the emitted
 * undici file (undici.ts) on its first use, not when Pi imports it, and gives the same undici the
 * rest of the process uses.
 *
 * It exports what Pi uses (PI_UNDICI_IMPORTS): a named import of any other name fails the main
 * build, and scripts/__tests__/pi-undici-imports.unit.test.ts fails a Pi release that reads
 * another member of the namespace.
 */
import { undiciModule } from '../../undici/undici'
import type { UndiciModule } from '../../undici/undici-module'
import { lazyProviderSdkClass } from '../provider-sdk-module'

export const Client = lazyProviderSdkClass(() => undiciModule().Client)

export const Pool = lazyProviderSdkClass(() => undiciModule().Pool)

export const EnvHttpProxyAgent = lazyProviderSdkClass(() => undiciModule().EnvHttpProxyAgent)

export function setGlobalDispatcher(
  dispatcher: Parameters<UndiciModule['setGlobalDispatcher']>[0],
) {
  undiciModule().setGlobalDispatcher(dispatcher)
}

export function install() {
  undiciModule().install()
}
