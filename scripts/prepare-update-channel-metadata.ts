import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isMatching, P } from '@diegogbrisa/ts-match'
import type { BuildChannel } from '../src/shared/types/build-identity'
import { updaterFeedChannel, type UpdateChannel } from '../src/shared/types/update-channel'
import { SUPPORTED_PLATFORM_FLOOR } from './supported-platform-floor'

type ReleasePlatform = 'mac' | 'linux' | 'windows'
type ReleaseFeedChannel = UpdateChannel | 'rc'

function releaseFeedChannel(channel: BuildChannel) {
  if (channel === 'stable') return 'stable' as const
  if (channel === 'alpha') return 'alpha' as const
  if (channel === 'beta') return 'beta' as const
  if (channel === 'rc') return 'rc' as const
  throw new Error('Development builds do not publish update metadata.')
}

function eligibleChannels(channel: ReleaseFeedChannel) {
  if (channel === 'stable') {
    return ['stable', 'beta', 'alpha'] satisfies readonly ReleaseFeedChannel[]
  }
  if (channel === 'beta') return ['beta', 'alpha'] satisfies readonly ReleaseFeedChannel[]
  if (channel === 'rc') return ['rc', 'beta', 'alpha'] satisfies readonly ReleaseFeedChannel[]
  return ['alpha'] satisfies readonly ReleaseFeedChannel[]
}

function metadataFilename(channel: ReleaseFeedChannel, platform: ReleasePlatform) {
  const suffix = platform === 'mac' ? '-mac' : platform === 'linux' ? '-linux' : ''
  const feedName = channel === 'rc' ? channel : updaterFeedChannel(channel)
  return `${feedName}${suffix}.yml`
}

const MINIMUM_SYSTEM_VERSION_KEY = /^minimumSystemVersion:/mu

/**
 * electron-builder writes no `minimumSystemVersion` into the macOS feed. electron-updater skips an
 * update whose `minimumSystemVersion` is above `os.release()`, so a Mac older than the launch floor
 * keeps the version it has instead of installing one that will not open.
 */
async function addMacosLaunchFloor(file: string) {
  const metadata = await fs.readFile(file, 'utf8')
  if (MINIMUM_SYSTEM_VERSION_KEY.test(metadata)) {
    throw new Error(`${path.basename(file)} already sets minimumSystemVersion.`)
  }
  const separator = metadata.endsWith('\n') ? '' : '\n'
  const kernelVersion = JSON.stringify(SUPPORTED_PLATFORM_FLOOR.macos.launchKernelVersion)
  await fs.writeFile(file, `${metadata}${separator}minimumSystemVersion: ${kernelVersion}\n`)
}

export async function prepareUpdateChannelMetadata(input: {
  readonly directory: string
  readonly buildChannel: BuildChannel
  readonly platform: ReleasePlatform
}) {
  const releaseChannel = releaseFeedChannel(input.buildChannel)
  const sourceName = metadataFilename(releaseChannel, input.platform)
  const source = path.join(input.directory, sourceName)
  await fs.access(source)
  if (input.platform === 'mac') await addMacosLaunchFloor(source)
  const written = [sourceName]
  for (const channel of eligibleChannels(releaseChannel)) {
    const targetName = metadataFilename(channel, input.platform)
    if (targetName === sourceName) continue
    await fs.copyFile(source, path.join(input.directory, targetName))
    written.push(targetName)
  }
  return written
}

async function main() {
  const [, , directory, buildChannel, platform] = process.argv
  if (!directory || !buildChannel || !platform) {
    throw new Error(
      'Usage: prepare-update-channel-metadata.ts <directory> <stable|rc|beta|alpha> <mac|linux|windows>',
    )
  }
  if (!isMatching(P.union('stable', 'rc', 'beta', 'alpha'), buildChannel)) {
    throw new Error(`Unsupported release build channel: ${buildChannel}.`)
  }
  if (!isMatching(P.union('mac', 'linux', 'windows'), platform)) {
    throw new Error(`Unsupported release platform: ${platform}.`)
  }
  await prepareUpdateChannelMetadata({
    directory: path.resolve(directory),
    buildChannel,
    platform,
  })
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
