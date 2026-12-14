/**
 * The file the main build emits from `src/main/host-main.ts` beside the main bundle: the Session
 * Host's Node entry, which the desktop app starts with Electron as Node and a standalone Host runs
 * on Node (ADR 0084, scripts/vite/main-host-entry.ts). Kept free of imports: the boot shim reads it.
 */
export const HOST_MAIN_FILE_NAME = 'host-main.js'
