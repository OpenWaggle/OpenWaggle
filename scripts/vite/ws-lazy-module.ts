import { realpathSync } from 'node:fs'
import path from 'node:path'
import { WS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import type { MainLazyModule } from './main-lazy-modules'

const wsDirectory = path.dirname(realpathSync(path.resolve('node_modules/ws/package.json')))

/**
 * `ws` (src/main/utils/main-lazy-module-file-names.ts), built from its ESM wrapper entry so named and
 * default exports match `import('ws')`. Only the legacy MCP WebSocket transport and Effect's
 * loopback HTTP server (`http-server-module.js`) load it, on first use.
 */
export const WS_LAZY_MODULE: MainLazyModule = {
  entry: path.join(wsDirectory, 'wrapper.mjs'),
  fileName: WS_MODULE_FILE_NAME,
  external: [],
  owns: ['ws'],
}
