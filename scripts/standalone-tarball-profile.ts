/**
 * The Build channel a standalone Host tarball smoke expects, and the check that the bundle baked
 * it. The bundle bakes its channel at build time (scripts/build-identity.ts); a released Host keeps
 * its state in `<config>/openwaggle`, the desktop app's profile (ADR 0032), and a dev build in
 * `<config>/OpenWaggle Dev (<slug>)`. A release tarball built without the channel stamp would run
 * on a separate, dev profile, with usage statistics off and errors tagged dev, so the smoke runs
 * the Host on its default state root and reads which profile it created.
 *
 * Dependency-free on purpose, like the smoke that imports it.
 */
import fs from 'node:fs/promises'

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
