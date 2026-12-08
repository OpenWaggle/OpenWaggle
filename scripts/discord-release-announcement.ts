/**
 * Release announcements (docs/release-and-versioning.md, "Release announcements"): the one Discord
 * message for one published desktop app version or package version, carrying its notes from the
 * published GitHub Release. App versions go to #releases and package versions to
 * #package-releases. Only a Stable app version mentions the opt-in Release pings role, in a
 * message of its own.
 *
 * Dependency-free on purpose: the release jobs run it with Node's built-in type stripping.
 *
 *   gh release view v1.0.0 --json tagName,body,url,isDraft,publishedAt > release.json
 *   node scripts/discord-release-announcement.ts --kind app --release release.json [--dry-run]
 *
 * Environment: DISCORD_CHANNEL_ID (unset: skip with a notice), DISCORD_BOT_TOKEN, and for app
 * releases DISCORD_RELEASE_PINGS_ROLE_ID (optional).
 */
import fs from 'node:fs'
import {
  announceRelease,
  isDiscordSnowflake,
  type DiscordDependencies,
  type DiscordMessagePayload,
  type DiscordPingPayload,
} from './discord-release-client.ts'
import { runWhenInvokedDirectly } from './support/direct-invocation.ts'

/** Discord's limit for an embed's description, in characters. */
export const EMBED_DESCRIPTION_LIMIT = 4096
const SITE_CHANGELOG_URL = 'https://openwaggle.ai/changelog/'
const NPM_PACKAGE_URL = 'https://www.npmjs.com/package'
const PACKAGE_SCOPE = '@openwaggle'
const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`
const APP_TAG_PATTERN = new RegExp(`^v(?<version>${SEMVER})$`, 'u')
const PACKAGE_TAG_PATTERN = new RegExp(`^(?<key>[a-z][a-z0-9-]*)-v(?<version>${SEMVER})$`, 'u')
const HEADING_PATTERN = /^#{1,6}\s+(?<text>\S.*?)\s*#*\s*$/u
const FENCE_PATTERN = /^\s{0,3}(?<marker>`{3,}|~{3,})/u
const EXTRA_BLANK_LINES = /\n{3,}/gu
const ARG_VALUE_OFFSET = 1
const JSON_INDENT = 2
const CLI_ARGUMENT_START_INDEX = 2
/** The OpenWaggle accent, also the website's `--color-accent`. */
const STABLE_COLOR = 0xf5a623
const RC_COLOR = 0x3b82f6
const BETA_COLOR = 0x8b5cf6
const ALPHA_COLOR = 0x64748b
const PACKAGE_COLOR = 0xb87410
const PRERELEASE_STAGES = [
  { stage: 'rc', label: 'RC', color: RC_COLOR },
  { stage: 'beta', label: 'Beta', color: BETA_COLOR },
  { stage: 'alpha', label: 'Alpha', color: ALPHA_COLOR },
] as const

export type ReleaseKind = 'app' | 'package'

/** The fields of `gh release view --json tagName,body,url,isDraft,publishedAt`. */
export interface PublishedRelease {
  readonly tagName: string
  readonly body: string
  readonly url: string
  readonly isDraft: boolean
  readonly publishedAt?: string
}

interface AnnouncementInput {
  readonly kind: ReleaseKind
  readonly release: PublishedRelease
  /** The Release pings role, mentioned only by a Stable app version. */
  readonly pingRoleId?: string
}

function tagVersion(pattern: RegExp, tagName: string, kind: ReleaseKind) {
  const groups = pattern.exec(tagName)?.groups
  if (groups?.version === undefined) throw new Error(`Not a ${kind} release tag: ${tagName}.`)
  return { key: groups.key ?? '', version: groups.version }
}

/** The changelog page's anchor for a version, as website/src/lib/changelog.ts writes it. */
function changelogAnchor(version: string) {
  return `v${version.toLowerCase().replaceAll(/[^0-9a-z]+/gu, '-')}`
}

function appStage(version: string) {
  if (!version.includes('-')) return { label: 'Stable', color: STABLE_COLOR, stable: true }
  const prerelease = PRERELEASE_STAGES.find(({ stage }) => version.includes(`-${stage}.`))
  if (prerelease === undefined) throw new Error(`Unknown release stage in version ${version}.`)
  return { label: prerelease.label, color: prerelease.color, stable: false }
}

function presentation({ kind, release }: AnnouncementInput) {
  const githubLink = `[GitHub Release](${release.url})`
  if (kind === 'app') {
    const { version } = tagVersion(APP_TAG_PATTERN, release.tagName, kind)
    const stage = appStage(version)
    return {
      title: `OpenWaggle ${version}`,
      color: stage.color,
      footer: `OpenWaggle desktop app · ${stage.label}`,
      links: `${githubLink} · [Changelog](${SITE_CHANGELOG_URL}#${changelogAnchor(version)})`,
      ping: stage.stable,
    }
  }
  const { key, version } = tagVersion(PACKAGE_TAG_PATTERN, release.tagName, kind)
  const name = `${PACKAGE_SCOPE}/${key}`
  return {
    title: `${name} ${version}`,
    color: PACKAGE_COLOR,
    footer: 'OpenWaggle package',
    links: `${githubLink} · [npm](${NPM_PACKAGE_URL}/${name}/v/${version})`,
    ping: false,
  }
}

/**
 * Release notes in the Markdown a Discord embed shows: headings become bold lines, and a leading
 * `## <version>` heading (a package changelog's) is dropped because the title names the version.
 */
export function discordNotes(body: string) {
  const lines = body.trim().split(/\r?\n/u)
  if (lines[0]?.startsWith('## ') === true) lines.shift()
  let fence: string | undefined
  const converted = lines.map((line) => {
    fence = nextFence(fence, line)
    const heading = fence === undefined ? HEADING_PATTERN.exec(line)?.groups?.text : undefined
    return heading === undefined ? line : `**${heading}**`
  })
  return converted.join('\n').replaceAll(EXTRA_BLANK_LINES, '\n\n').trim()
}

/**
 * The fence open after `line`. As in app-release-notes.ts and the website's changelog parser, a
 * fence closes only with its own marker character, at least as long as the one that opened it.
 */
function nextFence(fence: string | undefined, line: string) {
  const marker = FENCE_PATTERN.exec(line)?.groups?.marker
  if (marker === undefined) return fence
  if (fence === undefined) return marker
  return marker.startsWith(fence) ? undefined : fence
}

/** The whole lines of `notes` that fit in `budget` characters, or its start when none does. */
function fittingNotes(notes: string, budget: number) {
  const kept: string[] = []
  let length = 0
  for (const line of notes.split('\n')) {
    const added = (kept.length === 0 ? 0 : '\n'.length) + line.length
    if (length + added > budget) break
    kept.push(line)
    length += added
  }
  return kept.length === 0 ? notes.slice(0, budget) : kept.join('\n')
}

/**
 * The embed description: the notes, then the links. Notes longer than Discord allows are cut at
 * the last whole line that fits, and the links then invite the reader to the full notes.
 */
export function announcementDescription(notes: string, links: string) {
  const full = notes === '' ? links : `${notes}\n\n${links}`
  if (full.length <= EMBED_DESCRIPTION_LIMIT) return full
  const tail = `…\n\nRead the full notes: ${links}`
  const budget = EMBED_DESCRIPTION_LIMIT - tail.length - '\n'.length
  // Room for the fence the cut leaves open; a longer marker than ``` cuts once more.
  let closingFence = '\n```'
  let cut = fittingNotes(notes, budget - closingFence.length)
  let open = cut.split('\n').reduce(nextFence, undefined)
  if (open !== undefined && open.length + '\n'.length > closingFence.length) {
    closingFence = `\n${open}`
    cut = fittingNotes(notes, budget - closingFence.length)
    open = cut.split('\n').reduce(nextFence, undefined)
  }
  return `${cut}${open === undefined ? '' : `\n${open}`}\n${tail}`
}

/** The Discord message for one published release. It mentions nobody. */
export function buildAnnouncement(input: AnnouncementInput) {
  const view = presentation(input)
  const { publishedAt } = input.release
  const payload: DiscordMessagePayload = {
    allowed_mentions: { parse: [], roles: [] },
    embeds: [
      {
        title: view.title,
        url: input.release.url,
        description: announcementDescription(discordNotes(input.release.body), view.links),
        color: view.color,
        footer: { text: view.footer },
        ...(publishedAt === undefined || publishedAt === '' ? {} : { timestamp: publishedAt }),
      },
    ],
  }
  return payload
}

/** The Release pings mention that follows a Stable app announcement; none for anything else. */
export function buildPing(input: AnnouncementInput) {
  const view = presentation(input)
  const roleId = input.pingRoleId
  if (!view.ping || roleId === undefined) return undefined
  const ping: DiscordPingPayload = {
    content: `<@&${roleId}> ${view.title} is out.`,
    allowed_mentions: { parse: [], roles: [roleId] },
  }
  return ping
}

function field<T>(value: object, key: string, guard: (candidate: unknown) => candidate is T) {
  const candidate: unknown = key in value ? Reflect.get(value, key) : undefined
  if (!guard(candidate)) throw new Error(`The release JSON has no valid "${key}".`)
  return candidate
}

const isString = (candidate: unknown) => typeof candidate === 'string'
const isBoolean = (candidate: unknown) => typeof candidate === 'boolean'
const isOptionalString = (candidate: unknown) =>
  candidate === undefined || candidate === null || typeof candidate === 'string'

/** Decodes `gh release view --json tagName,body,url,isDraft,publishedAt` output. */
export function decodePublishedRelease(value: unknown) {
  if (typeof value !== 'object' || value === null) throw new Error('The release JSON is invalid.')
  const publishedAt = field(value, 'publishedAt', isOptionalString)
  const release: PublishedRelease = {
    tagName: field(value, 'tagName', isString),
    body: field(value, 'body', isString),
    url: field(value, 'url', isString),
    isDraft: field(value, 'isDraft', isBoolean),
    ...(typeof publishedAt === 'string' ? { publishedAt } : {}),
  }
  return release
}

function argument(args: readonly string[], name: string) {
  const index = args.indexOf(name)
  const value = index >= 0 ? args[index + ARG_VALUE_OFFSET] : undefined
  if (value === undefined || value === '') throw new Error(`Missing required argument ${name}.`)
  return value
}

function releaseKind(value: string) {
  if (value === 'app' || value === 'package') return value
  throw new Error(`--kind must be app or package, not ${value}.`)
}

export interface AnnouncementEnvironment {
  readonly DISCORD_BOT_TOKEN?: string
  readonly DISCORD_CHANNEL_ID?: string
  readonly DISCORD_RELEASE_PINGS_ROLE_ID?: string
}

function optionalId(value: string | undefined, name: string) {
  if (value === undefined || value === '') return undefined
  if (!isDiscordSnowflake(value)) throw new Error(`${name} is not a Discord ID: ${value}.`)
  return value
}

/** Announces the release that `--release` describes; `--dry-run` prints the message instead. */
export async function runAnnouncementCli(
  args: readonly string[],
  env: AnnouncementEnvironment,
  dependencies: DiscordDependencies,
) {
  const kind = releaseKind(argument(args, '--kind'))
  const parsed: unknown = JSON.parse(fs.readFileSync(argument(args, '--release'), 'utf8'))
  const release = decodePublishedRelease(parsed)
  if (release.isDraft) {
    throw new Error(`${release.tagName} is still a draft; announce it once published.`)
  }
  const pingRoleId = optionalId(env.DISCORD_RELEASE_PINGS_ROLE_ID, 'DISCORD_RELEASE_PINGS_ROLE_ID')
  const input: AnnouncementInput = { kind, release, ...(pingRoleId ? { pingRoleId } : {}) }
  const payload = buildAnnouncement(input)
  const ping = buildPing(input)
  if (ping === undefined && presentation(input).ping) {
    dependencies.log(
      `::notice::No Release pings role is configured, so ${release.tagName} pings nobody.`,
    )
  }
  if (args.includes('--dry-run')) {
    dependencies.log(
      JSON.stringify(ping === undefined ? [payload] : [payload, ping], null, JSON_INDENT),
    )
    return
  }
  const channelId = optionalId(env.DISCORD_CHANNEL_ID, 'DISCORD_CHANNEL_ID')
  if (channelId === undefined) {
    dependencies.log(
      `::notice::No Discord channel is configured, so ${release.tagName} was not announced.`,
    )
    return
  }
  const token = env.DISCORD_BOT_TOKEN
  if (token === undefined || token === '') {
    throw new Error('DISCORD_CHANNEL_ID is set but DISCORD_BOT_TOKEN is not.')
  }
  await announceRelease(dependencies, { token, channelId, payload, ...(ping ? { ping } : {}) })
}

runWhenInvokedDirectly(import.meta.url, () =>
  runAnnouncementCli(process.argv.slice(CLI_ARGUMENT_START_INDEX), process.env, {
    fetch,
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    log: (line) => process.stdout.write(`${line}\n`),
  }),
)
