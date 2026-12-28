import path from 'node:path'
import { NETWORK_PROXY_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { NETWORK_PROXY_PEER_SOURCES } from '../../src/main/adapters/network-proxy/network-proxy-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The Host's network proxy (src/main/adapters/network-proxy/network-proxy-module-file.ts, ADR
 * 0107). Its peers are the main bundle's modules it imports, the record of what it wrote into the
 * environment and the undici loader among them, so the file holds no copy of a module the main
 * bundle holds (`peers.sources`, checked by `check:main-bundle`). It imports no package.
 */
export const NETWORK_PROXY_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/network-proxy/network-proxy-module-entry.ts'),
  fileName: NETWORK_PROXY_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: [],
    sources: NETWORK_PROXY_PEER_SOURCES,
    slot: path.resolve('src/main/adapters/network-proxy/network-proxy-module-peers.ts'),
    slotExport: 'networkProxyPeer',
  },
  owns: [],
}
