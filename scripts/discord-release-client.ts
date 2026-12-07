/**
 * Posts one Release announcement to a Discord channel through the bot's REST API, then publishes
 * it to the servers that follow the channel (docs/release-and-versioning.md, "Release
 * announcements"). Every call is safe to repeat: the bot first looks for its own message about the
 * same release, so a rerun of a failed job posts nothing twice and only publishes what is left.
 *
 * Dependency-free on purpose: the release jobs run it with Node's built-in type stripping.
 */

const DISCORD_API_URL = 'https://discord.com/api/v10'
/** Discord asks bots for this exact User-Agent shape. */
const USER_AGENT = 'DiscordBot (https://github.com/OpenWaggle/OpenWaggle, 1)'
/** One page of the channel's newest messages; a release channel holds only these posts. */
const RECENT_MESSAGE_LIMIT = 100
const ANNOUNCEMENT_CHANNEL_TYPE = 5
const CROSSPOSTED_FLAG = 1
const FLAG_BIT_BASE = 2
const HTTP_NO_CONTENT = 204
const HTTP_TOO_MANY_REQUESTS = 429
const MAX_ATTEMPTS = 3
/** A longer rate limit fails the job; re-running it later finishes the announcement. */
const MAX_RATE_LIMIT_WAIT_SECONDS = 60
const MS_PER_SECOND = 1000
const SNOWFLAKE_PATTERN = /^\d{17,20}$/u

export interface DiscordEmbed {
  readonly title: string
  readonly url: string
  readonly description: string
  readonly color: number
  readonly footer: { readonly text: string }
  readonly timestamp?: string
}

export interface DiscordMessagePayload {
  readonly content?: string
  readonly allowed_mentions: {
    readonly parse: readonly string[]
    readonly roles: readonly string[]
  }
  readonly embeds: readonly [DiscordEmbed]
}

export interface DiscordDependencies {
  readonly fetch: typeof fetch
  readonly sleep: (milliseconds: number) => Promise<void>
  readonly log: (line: string) => void
}

interface AnnounceInput {
  readonly token: string
  readonly channelId: string
  readonly payload: DiscordMessagePayload
}

interface PostedMessage {
  readonly id: string
  readonly flags: number
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function stringField(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) return undefined
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : undefined
}

function numberField(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) return undefined
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'number' ? field : undefined
}

function requiredString(value: unknown, key: string, what: string) {
  const field = stringField(value, key)
  if (field === undefined) throw new Error(`Discord returned ${what} without a "${key}".`)
  return field
}

function postedMessage(value: unknown) {
  const message: PostedMessage = {
    id: requiredString(value, 'id', 'a message'),
    flags: numberField(value, 'flags') ?? 0,
  }
  return message
}

function firstEmbedUrl(value: unknown) {
  if (!isObject(value) || !('embeds' in value) || !Array.isArray(value.embeds)) return undefined
  const embeds: readonly unknown[] = value.embeds
  return stringField(embeds[0], 'url')
}

function authorId(value: unknown) {
  return isObject(value) && 'author' in value ? stringField(value.author, 'id') : undefined
}

export function isDiscordSnowflake(value: string) {
  return SNOWFLAKE_PATTERN.test(value)
}

function retryAfterSeconds(body: unknown) {
  return numberField(body, 'retry_after') ?? 1
}

async function readJson(response: Response) {
  const text = await response.text()
  if (text === '') return null
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return text
  }
}

function failureDetail(body: unknown) {
  return stringField(body, 'message') ?? (typeof body === 'string' ? body : JSON.stringify(body))
}

async function discordRequest(
  dependencies: DiscordDependencies,
  token: string,
  method: 'GET' | 'POST',
  route: string,
  body?: DiscordMessagePayload,
) {
  let attempt = 0
  while (true) {
    attempt += 1
    const response = await dependencies.fetch(`${DISCORD_API_URL}${route}`, {
      method,
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: body === undefined ? null : JSON.stringify(body),
    })
    if (response.status === HTTP_NO_CONTENT) return null
    const parsed: unknown = await readJson(response)
    if (response.ok) return parsed
    if (response.status === HTTP_TOO_MANY_REQUESTS && attempt < MAX_ATTEMPTS) {
      const seconds = retryAfterSeconds(parsed)
      if (seconds <= MAX_RATE_LIMIT_WAIT_SECONDS) {
        dependencies.log(`Discord rate limited ${method} ${route}; retrying in ${seconds}s.`)
        await dependencies.sleep(Math.ceil(seconds * MS_PER_SECOND))
        continue
      }
    }
    throw new Error(
      `Discord ${method} ${route} failed with HTTP ${response.status}: ${failureDetail(parsed)}`,
    )
  }
}

async function findExistingAnnouncement(
  dependencies: DiscordDependencies,
  { token, channelId, payload }: AnnounceInput,
) {
  const botId = requiredString(
    await discordRequest(dependencies, token, 'GET', '/users/@me'),
    'id',
    'the bot user',
  )
  const recent = await discordRequest(
    dependencies,
    token,
    'GET',
    `/channels/${channelId}/messages?limit=${RECENT_MESSAGE_LIMIT}`,
  )
  if (!Array.isArray(recent)) throw new Error('Discord returned no message list.')
  const messages: readonly unknown[] = recent
  const existing = messages.find(
    (message) => authorId(message) === botId && firstEmbedUrl(message) === payload.embeds[0].url,
  )
  return existing === undefined ? undefined : postedMessage(existing)
}

/**
 * Posts `payload` to the channel unless the bot already announced the same release (the same
 * embed URL), then publishes the message to following servers when the channel is an Announcement
 * channel and the message is not published yet.
 */
export async function announceRelease(dependencies: DiscordDependencies, input: AnnounceInput) {
  const { token, channelId, payload } = input
  if (!isDiscordSnowflake(channelId)) throw new Error(`Invalid Discord channel ID: ${channelId}.`)
  const channel = await discordRequest(dependencies, token, 'GET', `/channels/${channelId}`)
  const existing = await findExistingAnnouncement(dependencies, input)
  const title = payload.embeds[0].title
  const message =
    existing ??
    postedMessage(
      await discordRequest(dependencies, token, 'POST', `/channels/${channelId}/messages`, payload),
    )
  dependencies.log(
    existing === undefined ? `Announced ${title}.` : `${title} was already announced.`,
  )
  if (numberField(channel, 'type') !== ANNOUNCEMENT_CHANNEL_TYPE) {
    dependencies.log(
      `::notice::Channel ${channelId} is not an Announcement channel, so ${title} was not published to following servers.`,
    )
    return
  }
  // CROSSPOSTED is bit 0 of the message flags.
  if (Math.trunc(message.flags) % FLAG_BIT_BASE === CROSSPOSTED_FLAG) {
    dependencies.log(`${title} was already published to following servers.`)
    return
  }
  await discordRequest(
    dependencies,
    token,
    'POST',
    `/channels/${channelId}/messages/${message.id}/crosspost`,
  )
  dependencies.log(`Published ${title} to following servers.`)
}
