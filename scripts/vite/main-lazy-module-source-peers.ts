import path from 'node:path'

/*
 * The peer sources of a lazy module built from OpenWaggle's own source (`peers.sources`,
 * main-lazy-modules.ts): source modules of the main bundle that the module imports and must share,
 * named by their path from the checkout.
 */

/** A source module's path from the checkout, with forward slashes, as `sources` lists it. */
function checkoutSourcePath(id: string, checkout: string = process.cwd()) {
  return path.relative(checkout, id).replaceAll('\\', '/')
}

/** The listed peer source a resolved module is, or null when it is no peer. */
export function peerSourceOf(
  sources: readonly string[] | undefined,
  resolvedId: string,
  checkout: string = process.cwd(),
) {
  const source = checkoutSourcePath(resolvedId, checkout)
  return sources?.includes(source) === true ? source : null
}

/** The bundled modules that are a listed peer source: the main bundle's, copied into the module. */
export function bundledPeerSources(
  sources: readonly string[] | undefined,
  moduleIds: readonly string[],
  checkout: string = process.cwd(),
) {
  const listed = new Set(sources ?? [])
  return moduleIds.filter((id) => listed.has(checkoutSourcePath(id, checkout)))
}
