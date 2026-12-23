/**
 * The names a standalone Linux Session Host release uses (ADR 0095): the tarball the release
 * publishes, the folder at its root, and the checksum list beside it. The tarball builder
 * (`scripts/standalone-host-layout.ts`), `install.sh --server` and `openwaggle update` all read
 * them, so they live in one place.
 *
 * Build scripts import this module, so it imports nothing.
 */

/** The checksum list every release publishes, in `sha256sum` format. */
export const RELEASE_CHECKSUMS_ASSET_NAME = 'SHA256SUMS.txt'

export function standaloneHostRootName(version: string, arch: string) {
  return `openwaggle-host-${version}-linux-${arch}`
}

export function standaloneHostTarballFileName(version: string, arch: string) {
  return `${standaloneHostRootName(version, arch)}.tar.gz`
}
