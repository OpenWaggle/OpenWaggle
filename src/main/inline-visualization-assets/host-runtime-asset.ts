import hostRuntime from './host-runtime/host-runtime-entry?frame-runtime'
import { sha256Hasher } from '../adapters/platform/hashing'

const DIGEST_LENGTH = 16
let hostRuntimeDigest: string | null = null

/**
 * The inline visualization host runtime: the script the build makes from the typed module
 * host-runtime/host-runtime-entry.ts (scripts/vite/frame-runtime-import.ts), with a digest of it
 * for a URL the frame may cache for good. The frame loads it by that URL.
 */
export function hostRuntimeAsset() {
  hostRuntimeDigest ??= sha256Hasher().update(hostRuntime).digest('hex').slice(0, DIGEST_LENGTH)
  return { source: hostRuntime, digest: hostRuntimeDigest }
}
