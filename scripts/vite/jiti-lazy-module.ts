import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { JITI_MODULE_FILE_NAME } from '../../src/main/adapters/pi/jiti/jiti-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * jiti's static entry (`jiti/static`): jiti with its Babel transform imported up front, as Pi's
 * extension loader imports it once bundled. jiti comes with Pi rather than as the app's own
 * dependency, so it is found from Pi's directory.
 */
function jitiStaticEntry() {
  const piManifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  const jitiManifest = createRequire(piManifest).resolve('jiti/package.json')
  return path.join(path.dirname(jitiManifest), 'lib', 'jiti-static.mjs')
}

/** jiti, which Pi loads extension files with (src/main/adapters/pi/jiti/jiti-module-file.ts). */
export const JITI_LAZY_MODULE: MainLazyModule = {
  entry: jitiStaticEntry(),
  fileName: JITI_MODULE_FILE_NAME,
  external: [],
  owns: ['jiti'],
  replaces: {
    // Pi imports `jiti/static` once bundled (PI_BUNDLED_NODE) and `jiti` otherwise.
    specifiers: ['jiti', 'jiti/static'],
    loader: path.resolve('src/main/adapters/pi/jiti/jiti-static.ts'),
  },
}
