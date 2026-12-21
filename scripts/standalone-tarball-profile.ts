/**
 * The Build channel a standalone Host tarball smoke expects, and the checks that the bundle baked
 * exactly it. The bundle bakes its channel at build time (scripts/build-identity.ts), and a
 * tarball built without the release stamp would run as dev: a separate profile, usage statistics
 * off, errors tagged dev. Three facts must all name the expected channel:
 * - `app/standalone.json`'s `buildChannel`, which the builder records;
 * - the compile cache directory the running bundle creates, `<cache>/openwaggle/compile-cache/<channel>`
 *   (src/main/boot/main-compile-cache-location.ts), the one runtime trace of the exact channel;
 * - the state root the Host creates: a released Host keeps its state in `<config>/openwaggle`, the
 *   desktop app's profile shared by every released channel (ADR 0032), a dev build in
 *   `<config>/OpenWaggle Dev (<slug>)`.
 *
 * Dependency-free on purpose, like the smoke that imports it.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const RELEASED_PROFILE_NAME = 'openwaggle'
const DEV_PROFILE_PREFIX = 'OpenWaggle Dev ('
const EXPECT_CHANNEL_FLAG = '--expect-channel'

export const SMOKE_BUILD_CHANNELS = ['stable', 'alpha', 'beta', 'rc', 'dev'] as const
export type SmokeBuildChannel = (typeof SMOKE_BUILD_CHANNELS)[number]

function isSmokeBuildChannel(value: string | undefined): value is SmokeBuildChannel {
  return SMOKE_BUILD_CHANNELS.some((channel) => channel === value)
}

const USAGE = `Usage: standalone-tarball-smoke.ts <path-to-tarball.tar.gz> ${EXPECT_CHANNEL_FLAG} <${SMOKE_BUILD_CHANNELS.join('|')}>`

/** `<tarball> --expect-channel <channel>`; both are required, so no run skips the check. */
export function parseTarballSmokeArgs(args: readonly string[]) {
  let tarballPath: string | undefined
  let expectedChannel: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--') continue
    if (arg === EXPECT_CHANNEL_FLAG) {
      index += 1
      expectedChannel = args[index]
      continue
    }
    if (arg === undefined || arg.startsWith('--') || tarballPath !== undefined) {
      throw new Error(USAGE)
    }
    tarballPath = arg
  }
  if (tarballPath === undefined || !isSmokeBuildChannel(expectedChannel)) {
    throw new Error(USAGE)
  }
  return { tarballPath, expectedChannel }
}

/** Why the profiles under `configHome` do not match `expectedChannel`, or null when they do. */
export function profileProblem(entries: readonly string[], expectedChannel: SmokeBuildChannel) {
  const released = entries.includes(RELEASED_PROFILE_NAME)
  const dev = entries.filter((entry) => entry.startsWith(DEV_PROFILE_PREFIX))
  const found = `found ${entries.length === 0 ? 'nothing' : entries.map((entry) => JSON.stringify(entry)).join(', ')}`
  if (expectedChannel === 'dev') {
    return dev.length === 1 && !released
      ? null
      : `expected a dev build's "${DEV_PROFILE_PREFIX}<slug>)" state root, ${found}`
  }
  return released && dev.length === 0
    ? null
    : `expected the ${expectedChannel} build's "${RELEASED_PROFILE_NAME}" state root, the desktop app's; ${found}. Was the bundle built without OPENWAGGLE_RELEASE_CHANNEL?`
}

/** Throws unless `app/standalone.json` records exactly `expectedChannel`. */
export function assertMetadataChannel(buildChannel: string, expectedChannel: SmokeBuildChannel) {
  if (buildChannel !== expectedChannel) {
    throw new Error(
      `The standalone Host's Build channel is wrong: app/standalone.json records "${buildChannel}", expected "${expectedChannel}".`,
    )
  }
}

/**
 * Throws unless the bundle that ran created only `expectedChannel`'s compile cache under
 * `<cacheHome>/openwaggle/compile-cache`, which it names after the channel it baked.
 */
export async function assertCompileCacheChannel(
  cacheHome: string,
  expectedChannel: SmokeBuildChannel,
) {
  const entries = await fs
    .readdir(path.join(cacheHome, 'openwaggle', 'compile-cache'))
    .catch(() => [])
  if (entries.length !== 1 || entries[0] !== expectedChannel) {
    throw new Error(
      `The standalone Host's Build channel is wrong: the bundle's compile cache is ${entries.length === 0 ? 'missing' : entries.map((entry) => `"${entry}"`).join(', ')}, expected "${expectedChannel}".`,
    )
  }
}

/** Throws unless the Host created the state root of `expectedChannel` under `configHome`. */
export async function assertHostProfileChannel(
  configHome: string,
  expectedChannel: SmokeBuildChannel,
) {
  const entries = await fs.readdir(configHome).catch(() => [])
  const problem = profileProblem(entries, expectedChannel)
  if (problem !== null) {
    throw new Error(`The standalone Host's Build channel is wrong: ${problem}.`)
  }
}
