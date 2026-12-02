/** An `app.asar` path segment, between separators. */
const ASAR_SEGMENT = /([\\/])app\.asar([\\/])/u

/**
 * Where a file inside the packaged `app.asar` is when electron-builder unpacks it (`asarUnpack`):
 * the same path under `app.asar.unpacked`. A process other than Electron, such as the user's own
 * Node, can read only that copy. A path outside an archive (an unpackaged build) is unchanged.
 */
export function asarUnpackedPath(file: string) {
  return file.replace(ASAR_SEGMENT, '$1app.asar.unpacked$2')
}
