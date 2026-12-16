import type { PiProviderApisPeers } from './pi-provider-apis-module-contract'

/**
 * The modules the main bundle hands the emitted Pi provider APIs module. In the main build this
 * module's place is taken by one the build writes (scripts/vite/pi-provider-apis-main-plugin.ts),
 * with each module of pi-ai and each SDK stand-in the file imports. From source, as under test,
 * pi-ai loads its APIs itself and no file is emitted, so there is nothing to hand over.
 */
export const PI_PROVIDER_APIS_PEERS: PiProviderApisPeers = {}
