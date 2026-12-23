import { isUpdateChannel, type UpdateChannel } from '@shared/types/update-channel'
import { CliError } from '../../cli-error'
import { CommandCliUsageError } from '../../command-cli-option-contract'
import { hasFlag, option, type ParsedArguments } from '../../mcp-cli-arguments'
import { compareReleaseVersions } from '../../release-versions'
import { linuxInstallPaths } from './linux-install-paths'
import { readCurrentHostVersion } from './standalone-host-versions'
import {
  findChannelRelease,
  findTaggedRelease,
  type StandaloneRelease,
} from './standalone-release-source'
import type { StandaloneReleaseSource } from './standalone-release-fetch'
import { runPlatform } from './standalone-update-platform'
import type { HostStartMode } from './standalone-update-host'
import type { ServerSystem } from './systemd-service'

/*
 * Which release `openwaggle update` installs in the standalone build (ADR 0095), and what it
 * reports. The flags, the texts and the `--json` result follow the desktop app's `openwaggle
 * update` (`src/main/update-cli.ts`), so both builds read the same.
 */

const INSTALL_SERVER_COMMAND = 'curl -fsSL https://openwaggle.ai/install | bash -s -- --server'

/** The standalone Host `current` names. */
export interface InstalledHost {
  readonly name: string
  readonly version: string
  readonly arch: string
}

/** What an update found or did, the `result` of `openwaggle update --json`. */
export interface StandaloneUpdateResult {
  readonly savedChannel?: UpdateChannel
  readonly channel?: UpdateChannel
  readonly status: 'available' | 'up-to-date' | 'no-release' | 'updated'
  readonly version?: string
  readonly previousVersion?: string
  readonly host?: HostStartMode
}

export type UpdateTarget =
  | { readonly status: 'no-release' | 'up-to-date'; readonly channel?: UpdateChannel }
  | {
      readonly status: 'available'
      readonly channel?: UpdateChannel
      readonly unsavedChannel: boolean
      readonly release: StandaloneRelease
    }

/** Reads the saved update channel from the Session Host, after saving `requested` if given. */
export type ReadUpdateChannel = (requested: UpdateChannel | undefined) => Promise<UpdateChannel>

export async function readInstalledHost(system: ServerSystem, fallbackArch: string) {
  const { hostRoot } = linuxInstallPaths(system)
  const current = await runPlatform(readCurrentHostVersion(hostRoot))
  if (!current) {
    throw new CliError(
      'not_found',
      `openwaggle update updates the standalone Session Host that install.sh --server installed in ${hostRoot}, and none is installed there. Install it with: ${INSTALL_SERVER_COMMAND}`,
    )
  }
  return {
    name: current.name,
    version: current.version,
    arch: current.arch ?? fallbackArch,
  } satisfies InstalledHost
}

function parseChannel(value: string | undefined) {
  if (value === undefined) return undefined
  if (!isUpdateChannel(value)) {
    throw new CommandCliUsageError(`Unsupported update channel ${JSON.stringify(value)}.`)
  }
  return value
}

function normalizeTag(value: string) {
  const tag = value.startsWith('v') ? value : `v${value}`
  if (compareReleaseVersions(tag, tag) !== 0) {
    throw new CommandCliUsageError(`Invalid OpenWaggle version ${JSON.stringify(value)}.`)
  }
  return tag
}

function incomparable(tag: string, installed: InstalledHost) {
  return new CommandCliUsageError(
    `OpenWaggle cannot compare ${tag} with the installed version ${installed.version}, so it does not install it.`,
  )
}

/** An exact `--version`: never older than the installed one, and nothing to do when equal. */
export async function resolveExactTarget(
  source: StandaloneReleaseSource,
  installed: InstalledHost,
  version: string,
) {
  const tag = normalizeTag(version)
  const order = compareReleaseVersions(tag, installed.version)
  if (order === undefined) throw incomparable(tag, installed)
  if (order < 0) {
    throw new CommandCliUsageError(
      `OpenWaggle ${tag} is older than the installed ${installed.version}. Downgrades are unsupported: an older version may not open the data this version has already migrated.`,
    )
  }
  if (order === 0) return { status: 'up-to-date' } satisfies UpdateTarget
  const release = await findTaggedRelease(source, tag)
  // OPENWAGGLE_RELEASE_API_URL answers with whatever release it names, whatever was asked for.
  const requested = tag.slice(1)
  if (release.version !== requested) {
    throw new CliError(
      'internal',
      `The release source answered with OpenWaggle ${release.version}, not the requested ${requested}. Nothing was installed.`,
    )
  }
  const target: UpdateTarget = { status: 'available', unsavedChannel: false, release }
  return target
}

/**
 * The newest release on the channel: the requested one, saved unless this is a `--check`, else
 * the saved one, which defaults to the installed Build channel's (ADR 0032).
 */
export async function resolveChannelTarget(input: {
  readonly parsed: ParsedArguments
  readonly source: StandaloneReleaseSource
  readonly installed: InstalledHost
  readonly savedChannel: UpdateChannel | undefined
  readonly readChannel: ReadUpdateChannel
}) {
  const { parsed, source, installed, readChannel } = input
  const requested = parseChannel(option(parsed, 'channel'))
  // --check is read-only: it checks a requested channel without saving it.
  const unsavedChannel = hasFlag(parsed, 'check') && requested !== undefined
  let channel: UpdateChannel
  if (requested === undefined) channel = input.savedChannel ?? (await readChannel(undefined))
  else channel = unsavedChannel ? requested : await readChannel(requested)
  const release = await findChannelRelease(source, channel, installed.arch)
  return channelTarget(release, installed, channel, unsavedChannel)
}

function channelTarget(
  release: StandaloneRelease | undefined,
  installed: InstalledHost,
  channel: UpdateChannel,
  unsavedChannel: boolean,
) {
  if (!release) return { status: 'no-release', channel } satisfies UpdateTarget
  const order = compareReleaseVersions(release.version, installed.version)
  // An installed version that is not a release version cannot be called up to date.
  if (order === undefined) throw incomparable(release.tag, installed)
  if (order <= 0) return { status: 'up-to-date', channel } satisfies UpdateTarget
  const target: UpdateTarget = { status: 'available', channel, unsavedChannel, release }
  return target
}

/** The line a check, or an update with nothing to install, prints. */
export function reportText(target: UpdateTarget, installed: InstalledHost) {
  const on = target.channel ? ` on the ${target.channel} channel` : ''
  if (target.status === 'no-release') {
    return `OpenWaggle is up to date${on}: no release is available on it yet.`
  }
  if (target.status !== 'available') {
    return target.channel
      ? `OpenWaggle is up to date${on}.`
      : `OpenWaggle ${installed.version} is already installed.`
  }
  const unsaved = target.unsavedChannel ? ' The saved update channel was not changed.' : ''
  return `OpenWaggle ${target.release.version} is available${on}.${unsaved}`
}

export function reportResult(target: UpdateTarget, savedChannel: UpdateChannel | undefined) {
  return {
    ...(savedChannel === undefined ? {} : { savedChannel }),
    ...(target.channel === undefined ? {} : { channel: target.channel }),
    status: target.status,
    ...(target.status === 'available' ? { version: target.release.version } : {}),
  } satisfies StandaloneUpdateResult
}
