/**
 * Where the installed playwright-core's own command line is. No Effect service resolves a package
 * the way Node's loader does, so this file reads `node:module` (ADR 0083 names this folder as its
 * owner). The Session Host runs that command line to download and set up its headless browser
 * (ADR 0085), so the browser is the one this playwright-core release is tested with.
 */
import { createRequire } from 'node:module'
import { asarUnpackedPath } from '../../utils/asar-unpacked-path'

const PLAYWRIGHT_CORE_MANIFEST = 'playwright-core/package.json'
const CLI_FILE_NAME = 'cli.js'

/**
 * The command line, outside `app.asar` in a packaged app (electron-builder unpacks
 * playwright-core), so the installer and the download child it starts read real files.
 */
export function playwrightCoreCliPath() {
  const manifest = createRequire(import.meta.url).resolve(PLAYWRIGHT_CORE_MANIFEST)
  // The manifest and the command line sit side by side in the package folder.
  return asarUnpackedPath(
    `${manifest.slice(0, manifest.length - 'package.json'.length)}${CLI_FILE_NAME}`,
  )
}
