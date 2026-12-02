// An unversioned package documentation URL sends the reader on to its current versioned page
// (PackageAliasRedirect.astro). The page carries the destination path as data; this module, which
// Astro bundles into the page's script, computes the target and replaces the location.

/** The data attribute, on the alias page's root element, that holds the destination path. */
export const PACKAGE_ALIAS_TARGET_ATTRIBUTE = 'data-package-alias-target'

/**
 * Where the alias sends the reader: the destination path on the current host, followed by the
 * query and fragment the reader arrived with. A meta refresh drops the fragment, which is why the
 * page redirects from a script and keeps the meta refresh only for readers without JavaScript.
 */
export function packageAliasRedirectTarget(
  destinationPath: string,
  location: Pick<Location, 'search' | 'hash'>,
) {
  return destinationPath + location.search + location.hash
}

/**
 * Replaces the location with the alias's target. Returns the target, or null when no element under
 * `root` carries a destination, in which case the location is left alone.
 */
export function redirectPackageAlias(
  root: Pick<Document, 'querySelector'>,
  location: Pick<Location, 'search' | 'hash' | 'replace'>,
) {
  const destinationPath = root
    .querySelector(`[${PACKAGE_ALIAS_TARGET_ATTRIBUTE}]`)
    ?.getAttribute(PACKAGE_ALIAS_TARGET_ATTRIBUTE)
  if (!destinationPath) return null
  const target = packageAliasRedirectTarget(destinationPath, location)
  location.replace(target)
  return target
}
