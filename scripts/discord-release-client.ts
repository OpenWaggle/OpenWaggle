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

interface DiscordAllowedMentions {
  readonly parse: readonly string[]
  readonly roles: readonly string[]
}

/** The announcement itself: one embed that mentions nobody, so it can go to following servers. */
export interface DiscordMessagePayload {
  readonly allowed_mentions: DiscordAllowedMentions
  readonly embeds: readonly [DiscordEmbed]
}

/**
 * The Release pings mention, a message of its own that is never published to following servers:
 * a role from this server would show there as a deleted role.
 */
export interface DiscordPingPayload {
  readonly content: string
  readonly allowed_mentions: DiscordAllowedMentions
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
  readonly ping?: DiscordPingPayload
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
  body?: DiscordMessagePayload | DiscordPingPayload,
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

function messageContent(value: unknown) {
  return stringField(value, 'content')
}

/** The bot's own messages among the channel's newest ones. */
async function recentBotMessages(
  dependencies: DiscordDependencies,
  token: string,
  channelId: string,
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
  return messages.filter((message) => authorId(message) === botId)
}

async function publishToFollowers(
  dependencies: DiscordDependencies,
  { token, channelId }: AnnounceInput,
  message: PostedMessage,
  title: string,
) {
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

/**
 * Posts `payload` to the channel unless the bot already announced the same release (the same
 * embed URL), publishes it to following servers when the channel is an Announcement channel and
 * it is not published yet, then posts the `ping` message unless the bot already did.
 */
export async function announceRelease(dependencies: DiscordDependencies, input: AnnounceInput) {
  const { token, channelId, payload, ping } = input
  if (!isDiscordSnowflake(channelId)) throw new Error(`Invalid Discord channel ID: ${channelId}.`)
  const channel = await discordRequest(dependencies, token, 'GET', `/channels/${channelId}`)
  const own = await recentBotMessages(dependencies, token, channelId)
  const existing = own.find((message) => firstEmbedUrl(message) === payload.embeds[0].url)
  const title = payload.embeds[0].title
  const route = `/channels/${channelId}/messages`
  const message = postedMessage(
    existing ?? (await discordRequest(dependencies, token, 'POST', route, payload)),
  )
  dependencies.log(
    existing === undefined ? `Announced ${title}.` : `${title} was already announced.`,
  )
  if (numberField(channel, 'type') === ANNOUNCEMENT_CHANNEL_TYPE) {
    await publishToFollowers(dependencies, input, message, title)
  } else {
    dependencies.log(
      `::notice::Channel ${channelId} is not an Announcement channel, so ${title} was not published to following servers.`,
    )
  }
  if (ping === undefined) return
  if (own.some((candidate) => messageContent(candidate) === ping.content)) {
    dependencies.log(`The Release pings role was already mentioned for ${title}.`)
    return
  }
  await discordRequest(dependencies, token, 'POST', route, ping)
  dependencies.log(`Mentioned the Release pings role for ${title}.`)
}
