import type { UpdateChannel } from '@shared/types/update-channel'

/*
 * OpenWaggle's release versions and which update channel receives each one (ADR 0032, ADR 0040),
 * shared by the desktop app's updater (`update-feed.ts`) and the standalone Host's
 * `openwaggle update` (ADR 0095). Pure and dependency-free, so the server CLI module takes it from
 * the main bundle as a peer.
 */

const RELEASE_TAG_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/u
const CHANNEL_RANK = { alpha: 0, beta: 1, rc: 2, stable: 3 } as const

interface ParsedReleaseVersion {
  readonly core: readonly [number, number, number]
  readonly channel: keyof typeof CHANNEL_RANK
  readonly sequence: number
}

function parseReleaseVersion(tag: string) {
  const match = RELEASE_TAG_PATTERN.exec(tag)
  if (!match) return
  const [, major, minor, patch, prerelease, sequence] = match
  const channel = prerelease ?? 'stable'
  if (channel !== 'alpha' && channel !== 'beta' && channel !== 'rc' && channel !== 'stable') {
    return
  }
  return {
    core: [Number(major), Number(minor), Number(patch)],
    channel,
    sequence: sequence === undefined ? 0 : Number(sequence),
  } satisfies ParsedReleaseVersion
}

function compareParsedVersions(left: ParsedReleaseVersion, right: ParsedReleaseVersion) {
  for (let index = 0; index < left.core.length; index += 1) {
    const difference = (left.core[index] ?? 0) - (right.core[index] ?? 0)
    if (difference !== 0) return difference
  }
  const channelDifference = CHANNEL_RANK[left.channel] - CHANNEL_RANK[right.channel]
  return channelDifference === 0 ? left.sequence - right.sequence : channelDifference
}

function isEligibleReleaseChannel(
  releaseChannel: ParsedReleaseVersion['channel'],
  updateChannel: UpdateChannel,
) {
  if (releaseChannel === 'stable') return true
  if (updateChannel === 'stable') return false
  // Beta and Alpha both accept release candidates, so the RC validation window
  // reaches every prerelease user; only Alpha accepts Alpha builds.
  return releaseChannel !== 'alpha' || updateChannel === 'alpha'
}

/**
 * Whether `version` is a release version as a version folder and tarball name it, without the
 * tag's `v`: `1.2.3`, or `1.2.3-alpha.1`, `-beta.1` or `-rc.1`.
 */
export function isReleaseVersion(version: string) {
  return !version.startsWith('v') && parseReleaseVersion(version) !== undefined
}

export function isVersionEligibleForChannel(version: string, channel: UpdateChannel) {
  const parsed = parseReleaseVersion(version)
  return parsed !== undefined && isEligibleReleaseChannel(parsed.channel, channel)
}

/**
 * Orders two release versions (`v` optional): negative when `left` is older, 0 when equal, and
 * undefined when either is not a release version.
 */
export function compareReleaseVersions(left: string, right: string) {
  const parsedLeft = parseReleaseVersion(left)
  const parsedRight = parseReleaseVersion(right)
  if (!parsedLeft || !parsedRight) return undefined
  return compareParsedVersions(parsedLeft, parsedRight)
}

/**
 * The newest release the channel receives among those `isComplete` accepts. A release is listed as
 * soon as it is published, before its assets finish uploading, so callers accept only a release
 * that already has the asset they will download.
 */
export function newestEligibleRelease<Release extends { readonly tag_name: string }>(
  releases: readonly Release[],
  channel: UpdateChannel,
  isComplete: (release: Release) => boolean,
) {
  let selected: { readonly release: Release; readonly version: ParsedReleaseVersion } | undefined
  for (const release of releases) {
    const version = parseReleaseVersion(release.tag_name)
    if (!version || !isEligibleReleaseChannel(version.channel, channel)) continue
    if (!isComplete(release)) continue
    if (!selected || compareParsedVersions(version, selected.version) > 0) {
      selected = { release, version }
    }
  }
  return selected?.release
}
