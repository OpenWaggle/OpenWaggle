import { platformPath } from '../platform/platform-services'

/** Check whether `targetPath` is equal to or inside `basePath`. */
export function isPathInside(basePath: string, targetPath: string) {
  const path = platformPath()
  const relative = path.relative(basePath, targetPath)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}
