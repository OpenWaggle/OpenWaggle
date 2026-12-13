import type { PiInteractivePeers } from './pi-interactive-module-contract'

/**
 * The modules the emitted Pi interactive module shares with the main bundle, held from when the
 * main bundle hands them over (`loadPiInteractive`) for the file's imports of them. The build
 * resolves each of those imports to a stand-in that reads its module here
 * (scripts/vite/pi-interactive-lazy-module.ts).
 */
let provided: PiInteractivePeers | null = null

export function providePiInteractivePeers(peers: PiInteractivePeers) {
  provided = peers
}

/** One shared module. Throws for one the main bundle did not hand over: the builds disagree. */
export function piInteractivePeer(name: string) {
  const peer = provided?.[name]
  if (peer === undefined) {
    throw new Error(
      `The Pi interactive module imports ${name}, which the main bundle did not hand it.`,
    )
  }
  return peer()
}
