import * as Effect from 'effect/Effect'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { isPathInside } from '../../utils/paths'
import { normalizeManifestRelativePath } from './content-hash-input'
import { realPathAsStored } from '../filesystem/real-path-as-stored'

export function resolvePackageRelativePath(packagePath: string, relativePath: string) {
  const path = platformPath()
  const resolvedPackagePath = path.resolve(packagePath)
  const resolvedCandidatePath = path.resolve(
    packagePath,
    normalizeManifestRelativePath(relativePath),
  )
  return isPathInside(resolvedPackagePath, resolvedCandidatePath) ? resolvedCandidatePath : null
}

export async function resolveSafePackageFilePath(packagePath: string, relativePath: string) {
  const candidatePath = resolvePackageRelativePath(packagePath, relativePath)
  if (!candidatePath) {
    return null
  }

  // Both in the letter case the volume stores, so a link spelled in another case stays inside.
  const [realPackagePath, realCandidatePath] = await runPlatformEffect(
    Effect.all([realPathAsStored(packagePath), realPathAsStored(candidatePath)], {
      concurrency: 'unbounded',
    }),
  )
  return isPathInside(realPackagePath, realCandidatePath) ? realCandidatePath : null
}
