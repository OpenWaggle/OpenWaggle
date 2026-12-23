import { CliError } from '../../cli-error'
import { compareReleaseVersions } from '../../release-versions'
import { RELEASE_CHECKSUMS_ASSET_NAME } from './standalone-host-names'
import {
  checksumsAsset,
  type DownloadedReleaseAsset,
  fetchReleaseText,
  type StandaloneRelease,
} from './standalone-release-source'
import type { StandaloneReleaseSource } from './standalone-release-fetch'

/*
 * ADR 0095: every standalone Host install and update runs through one ordered list of release
 * checks, the same list `install.sh --server` keeps in `RELEASE_CHECKS`. Each entry records the
 * release version it arrived in, so a stronger check (the artifact attestation) is one more entry
 * here with nothing else changing. A failed check installs nothing and has no override.
 */

const SHA256_HEX = /^[0-9a-f]{64}$/u

/** What a check reads: the release, the downloaded tarball, and a pinned way to fetch more. */
export interface ReleaseCheckContext {
  readonly release: StandaloneRelease
  readonly artifact: DownloadedReleaseAsset
  readonly source: StandaloneReleaseSource
}

export interface ReleaseCheck {
  /** The release version the check arrived in: it runs for that version and every later one. */
  readonly since: string
  readonly name: string
  /** Resolves when the release passes, and throws the reason it does not. */
  readonly run: (context: ReleaseCheckContext) => Promise<void>
}

/** A release that failed a check, or that no check could vouch for. */
export class ReleaseCheckError extends CliError {
  override readonly name = 'ReleaseCheckError'

  constructor(message: string, kind: 'internal' | 'timeout' = 'internal') {
    super(kind, `${message} Nothing was installed.`)
  }
}

/** The SHA-256 that a `sha256sum`-format list gives for exactly this file name. */
export function expectedChecksum(checksums: string, fileName: string) {
  for (const line of checksums.split('\n')) {
    const [hash, entry] = line.trim().split(/\s+/u)
    if (hash && entry?.replace(/^\*/u, '') === fileName) return hash.toLowerCase()
  }
  return undefined
}

async function verifySha256Checksum(context: ReleaseCheckContext) {
  const { artifact, release, source } = context
  const list = checksumsAsset(release)
  if (!list) {
    throw new ReleaseCheckError(
      `Release ${release.tag} does not include ${RELEASE_CHECKSUMS_ASSET_NAME}; refusing to install an unverified release.`,
    )
  }
  const checksums = await fetchReleaseText(source, list.url).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    throw new ReleaseCheckError(
      `Could not download ${RELEASE_CHECKSUMS_ASSET_NAME} (${detail}); refusing to install an unverified release.`,
      error instanceof CliError && error.kind === 'timeout' ? 'timeout' : 'internal',
    )
  })
  const expected = expectedChecksum(checksums, artifact.name)
  if (!expected || !SHA256_HEX.test(expected)) {
    throw new ReleaseCheckError(
      `${RELEASE_CHECKSUMS_ASSET_NAME} does not list a valid SHA-256 checksum for ${artifact.name}; refusing to install an unverified release.`,
    )
  }
  if (expected !== artifact.sha256.toLowerCase()) {
    throw new ReleaseCheckError(
      `Checksum mismatch for ${artifact.name}! Expected ${expected}, got ${artifact.sha256}. Refusing to install.`,
    )
  }
}

/** The ordered checks, oldest first. `install.sh`'s `RELEASE_CHECKS` lists the same entries. */
export const RELEASE_CHECKS: readonly ReleaseCheck[] = [
  { since: '0.0.0', name: 'sha256-checksum', run: verifySha256Checksum },
]

/** Whether a check that arrived in `since` applies to `version`; an unknown version runs every check. */
function checkApplies(since: string, version: string) {
  if (since === '0.0.0') return true
  const order = compareReleaseVersions(version, since)
  return order === undefined || order >= 0
}

/**
 * Runs every check that applies to the release, in order, and returns their names. It refuses a
 * release that any check fails, and one that no check applied to.
 */
export async function verifyStandaloneRelease(
  context: ReleaseCheckContext,
  checks: readonly ReleaseCheck[] = RELEASE_CHECKS,
) {
  const ran: string[] = []
  for (const check of checks) {
    if (!checkApplies(check.since, context.release.version)) continue
    await check.run(context)
    ran.push(check.name)
  }
  if (ran.length === 0) {
    throw new ReleaseCheckError(
      `No release check applied to ${context.release.tag}; refusing to install it.`,
    )
  }
  return ran
}
