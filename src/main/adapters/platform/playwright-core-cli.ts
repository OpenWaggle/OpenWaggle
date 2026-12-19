/**
 * Where the installed playwright-core's own command line is, resolved as Node's loader does
 * (`package-resolution.ts`, ADR 0089). The Session Host runs that command line to download and set
 * up its headless browser (ADR 0092), so the browser is the one this playwright-core release is
 * tested with.
 */
import { asarUnpackedPath } from '../../utils/asar-unpacked-path'
import { resolvePackage } from './package-resolution'

const PLAYWRIGHT_CORE_MANIFEST = 'playwright-core/package.json'
const CLI_FILE_NAME = 'cli.js'

/**
 * The command line, outside `app.asar` in a packaged app (electron-builder unpacks
 * playwright-core), so the installer and the download child it starts read real files.
 */
export function playwrightCoreCliPath() {
  const manifest = resolvePackage(PLAYWRIGHT_CORE_MANIFEST, import.meta.url)
  // The manifest and the command line sit side by side in the package folder.
  return asarUnpackedPath(
    `${manifest.slice(0, manifest.length - 'package.json'.length)}${CLI_FILE_NAME}`,
  )
}
