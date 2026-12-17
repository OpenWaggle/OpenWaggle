import * as Effect from 'effect/Effect'
import { findPiCodingAgentPackageDirectory } from './boot/pi-package-directory'
import { applyPiPackageDirectory } from './env'
import { platformPath } from './platform/platform-services'

/**
 * Points Pi at its installed package before any Pi module evaluates: Pi reads `VERSION` from its
 * package.json at module load. Imported for its side effect near the top of index.ts, after the
 * platform services are installed.
 */
const thisFile = Effect.runSync(platformPath().fromFileUrl(new URL(import.meta.url)))
applyPiPackageDirectory(findPiCodingAgentPackageDirectory(thisFile))
