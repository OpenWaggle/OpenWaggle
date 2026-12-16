import type { PiProviderApisPeers } from './pi-provider-apis-module-contract'

/**
 * The modules the emitted Pi provider APIs module shares with the main bundle, held from when the
 * main bundle hands them over (`loadPiProviderApi`) for the file's imports of them. The build
 * resolves each of those imports to a stand-in that reads its module here
 * (scripts/vite/pi-provider-apis-lazy-module.ts).
 */
let provided: PiProviderApisPeers | null = null

export function providePiProviderApisPeers(peers: PiProviderApisPeers) {
  provided = peers
}

/** One shared module. Throws for one the main bundle did not hand over: the builds disagree. */
export function piProviderApisPeer(name: string) {
  const peer = provided?.[name]
  if (peer === undefined) {
    throw new Error(
      `The Pi provider APIs module imports ${name}, which the main bundle did not hand it.`,
    )
  }
  return peer()
}
