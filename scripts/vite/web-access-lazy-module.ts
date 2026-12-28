import path from 'node:path'
import { WEB_ACCESS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { WEB_ACCESS_PEER_PACKAGES } from '../../src/main/adapters/pi/web-access/web-access-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/** OpenWaggle's web search fork (src/main/adapters/pi/web-access/web-access-module-file.ts). */
export const WEB_ACCESS_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/pi/web-access/web-access-module-entry.ts'),
  fileName: WEB_ACCESS_MODULE_FILE_NAME,
  // PDFs are read with the copy the attachment parser worker loads (RUNTIME_RESOLVED_PACKAGES).
  external: ['unpdf', 'unpdf/pdfjs'],
  peers: {
    packages: WEB_ACCESS_PEER_PACKAGES,
    slot: path.resolve('src/main/adapters/pi/web-access/web-access-module-peers.ts'),
    slotExport: 'webAccessPeer',
  },
  owns: ['@openwaggle/web-access'],
}
