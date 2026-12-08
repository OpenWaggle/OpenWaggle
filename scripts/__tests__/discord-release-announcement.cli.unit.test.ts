import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  runAnnouncementCli,
  type AnnouncementEnvironment,
  type PublishedRelease,
} from '../discord-release-announcement'

const CHANNEL_ID = '1476187129712476201'
const ROLE_ID = '1476187129712476202'
const BOT_ID = '1476187129712476203'
const POSTED_ID = '1476187129712476204'
const PING_ID = '1476187129712476205'
const ANNOUNCEMENT_CHANNEL = 5
const TEXT_CHANNEL = 0
const CROSSPOSTED = 1
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const HTTP_FORBIDDEN = 403
const HTTP_TOO_MANY_REQUESTS = 429

function appRelease(version: string) {
  const release: PublishedRelease = {
    tagName: `v${version}`,
    body: '### Fixes\n\n- **chat:** fix a thing',
    url: `https://github.com/OpenWaggle/OpenWaggle/releases/tag/v${version}`,
    isDraft: false,
  }
  return release
}

interface FakeMessage {
  id: string
  flags: number
  author: { id: string }
  content?: string
  embeds: { url: string }[]
}

interface FakeDiscordOptions {
  readonly channelType?: number
  readonly messages?: FakeMessage[]
  readonly failures?: Readonly<Record<string, readonly [number, unknown][]>>
}

/** The message the fake stores for a POST: an announcement has an embed URL, a ping only content. */
function sentMessage(sent: string) {
  const url = /"url":"(?<url>[^"]+)"/u.exec(sent)?.groups?.url
  const content = /"content":"(?<content>[^"]+)"/u.exec(sent)?.groups?.content
  const posted: FakeMessage = {
    id: url === undefined ? PING_ID : POSTED_ID,
    flags: 0,
    author: { id: BOT_ID },
    ...(content === undefined ? {} : { content }),
    embeds: url === undefined ? [] : [{ url }],
  }
  return posted
}

/** An in-memory stand-in for the Discord REST routes the announcement uses. */
function fakeDiscord({
  channelType = ANNOUNCEMENT_CHANNEL,
  messages = [],
  failures = {},
}: FakeDiscordOptions) {
  const calls: string[] = []
  const pending = new Map(Object.entries(failures).map(([route, queue]) => [route, [...queue]]))
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const handle = (method: string, route: string, body: string | null) => {
    if (route === '/users/@me') return json(HTTP_OK, { id: BOT_ID })
    if (route === `/channels/${CHANNEL_ID}`) {
      return json(HTTP_OK, { id: CHANNEL_ID, type: channelType })
    }
    if (route.startsWith(`/channels/${CHANNEL_ID}/messages?`)) return json(HTTP_OK, messages)
    if (method === 'POST' && route === `/channels/${CHANNEL_ID}/messages`) {
      const posted = sentMessage(body ?? '{}')
      messages.unshift(posted)
      return json(HTTP_OK, posted)
    }
    const crosspost = /^\/channels\/\d+\/messages\/(?<id>\d+)\/crosspost$/u.exec(route)?.groups?.id
    const target = messages.find((message) => message.id === crosspost)
    if (method === 'POST' && target !== undefined) {
      target.flags = CROSSPOSTED
      return json(HTTP_OK, target)
    }
    return json(HTTP_NOT_FOUND, { message: 'Unknown route' })
  }
  const fetchFake: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const route = url.replace('https://discord.com/api/v10', '')
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${route}`)
    const failure = pending.get(`${method} ${route}`)?.shift()
    if (failure !== undefined) return json(failure[0], failure[1])
    return handle(method, route, typeof init?.body === 'string' ? init.body : null)
  }
  return { calls, messages, fetch: fetchFake }
}

describe('runAnnouncementCli', () => {
  let directory: string
  let releasePath: string
  let log: string[]
  let sleeps: number[]
  const env: AnnouncementEnvironment = {
    DISCORD_BOT_TOKEN: 'token',
    DISCORD_CHANNEL_ID: CHANNEL_ID,
    DISCORD_RELEASE_PINGS_ROLE_ID: ROLE_ID,
  }
  const args = () => ['--kind', 'app', '--release', releasePath]
  const dependencies = (fetchFake: typeof fetch) => ({
    fetch: fetchFake,
    sleep: async (milliseconds: number) => {
      sleeps.push(milliseconds)
    },
    log: (line: string) => {
      log.push(line)
    },
  })
  const writeRelease = (release: PublishedRelease) =>
    fs.writeFileSync(releasePath, JSON.stringify(release))

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-announcement-'))
    releasePath = path.join(directory, 'release.json')
    log = []
    sleeps = []
    writeRelease(appRelease('1.0.0-beta.53'))
  })

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })

  it('posts the announcement, then publishes it to following servers', async () => {
    const discord = fakeDiscord({})
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(discord.calls.filter((call) => call.startsWith('POST'))).toEqual([
      `POST /channels/${CHANNEL_ID}/messages`,
      `POST /channels/${CHANNEL_ID}/messages/${POSTED_ID}/crosspost`,
    ])
    expect(discord.messages).toHaveLength(1)
  })

  it('mentions Release pings for a Stable version in a message it never publishes', async () => {
    writeRelease(appRelease('1.0.0'))
    const discord = fakeDiscord({})
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(discord.calls.filter((call) => call.startsWith('POST'))).toEqual([
      `POST /channels/${CHANNEL_ID}/messages`,
      `POST /channels/${CHANNEL_ID}/messages/${POSTED_ID}/crosspost`,
      `POST /channels/${CHANNEL_ID}/messages`,
    ])
    expect(discord.messages[0]).toMatchObject({
      id: PING_ID,
      flags: 0,
      content: `<@&${ROLE_ID}> OpenWaggle 1.0.0 is out.`,
    })
  })

  it.each([
    ['both messages', true, []],
    ['only the announcement', false, [`POST /channels/${CHANNEL_ID}/messages`]],
  ])(
    'posts only what a Stable rerun finds missing when it finds %s',
    async (_name, pinged, posts) => {
      writeRelease(appRelease('1.0.0'))
      const announcement = {
        id: POSTED_ID,
        flags: CROSSPOSTED,
        author: { id: BOT_ID },
        embeds: [{ url: appRelease('1.0.0').url }],
      }
      const ping = {
        id: PING_ID,
        flags: 0,
        author: { id: BOT_ID },
        content: `<@&${ROLE_ID}> OpenWaggle 1.0.0 is out.`,
        embeds: [],
      }
      const discord = fakeDiscord({ messages: pinged ? [ping, announcement] : [announcement] })
      await runAnnouncementCli(args(), env, dependencies(discord.fetch))
      expect(discord.calls.filter((call) => call.startsWith('POST'))).toEqual(posts)
    },
  )

  it.each([
    ['posted and published', CROSSPOSTED, []],
    [
      'posted but not published',
      0,
      [`POST /channels/${CHANNEL_ID}/messages/${POSTED_ID}/crosspost`],
    ],
  ])('never posts twice when a rerun finds the release already %s', async (_name, flags, posts) => {
    const existing = {
      id: POSTED_ID,
      flags,
      author: { id: BOT_ID },
      embeds: [{ url: appRelease('1.0.0-beta.53').url }],
    }
    const discord = fakeDiscord({ messages: [existing] })
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(discord.calls.filter((call) => call.startsWith('POST'))).toEqual(posts)
  })

  it('posts again when only another author announced the release', async () => {
    const other = {
      id: '1',
      flags: 0,
      author: { id: '2' },
      embeds: [{ url: appRelease('1.0.0-beta.53').url }],
    }
    const discord = fakeDiscord({ messages: [other] })
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(discord.calls).toContain(`POST /channels/${CHANNEL_ID}/messages`)
  })

  it('posts without publishing in a channel that is not an Announcement channel', async () => {
    const discord = fakeDiscord({ channelType: TEXT_CHANNEL })
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(discord.calls.filter((call) => call.startsWith('POST'))).toEqual([
      `POST /channels/${CHANNEL_ID}/messages`,
    ])
    expect(log.at(-1)).toMatch(/^::notice::Channel \d+ is not an Announcement channel/u)
  })

  it('waits out a short rate limit and retries', async () => {
    const route = `POST /channels/${CHANNEL_ID}/messages`
    const discord = fakeDiscord({
      failures: { [route]: [[HTTP_TOO_MANY_REQUESTS, { retry_after: 1.5 }]] },
    })
    await runAnnouncementCli(args(), env, dependencies(discord.fetch))
    expect(sleeps).toEqual([1500])
    expect(discord.calls.filter((call) => call === route)).toHaveLength(2)
  })

  it.each([
    ['a long rate limit', HTTP_TOO_MANY_REQUESTS, { retry_after: 3600 }, /HTTP 429/u],
    [
      'a refusal',
      HTTP_FORBIDDEN,
      { message: 'Missing Permissions' },
      /HTTP 403: Missing Permissions/u,
    ],
  ])('fails the job on %s', async (_name, status, body, error) => {
    const route = `POST /channels/${CHANNEL_ID}/messages`
    const discord = fakeDiscord({ failures: { [route]: [[status, body]] } })
    await expect(runAnnouncementCli(args(), env, dependencies(discord.fetch))).rejects.toThrow(
      error,
    )
  })

  it('skips with a notice when no channel is configured', async () => {
    const discord = fakeDiscord({})
    await runAnnouncementCli(args(), {}, dependencies(discord.fetch))
    expect(discord.calls).toEqual([])
    expect(log).toEqual([
      '::notice::No Discord channel is configured, so v1.0.0-beta.53 was not announced.',
    ])
  })

  it.each([
    [
      'a configured channel without a token',
      { DISCORD_CHANNEL_ID: CHANNEL_ID },
      /DISCORD_BOT_TOKEN/u,
    ],
    [
      'a channel ID that is not a Discord ID',
      { ...env, DISCORD_CHANNEL_ID: '../guilds' },
      /not a Discord ID/u,
    ],
  ])('refuses %s', async (_name, environment, error) => {
    const discord = fakeDiscord({})
    await expect(
      runAnnouncementCli(args(), environment, dependencies(discord.fetch)),
    ).rejects.toThrow(error)
    expect(discord.calls).toEqual([])
  })

  it('refuses a draft release', async () => {
    writeRelease({ ...appRelease('1.0.0'), isDraft: true })
    await expect(
      runAnnouncementCli(args(), env, dependencies(fakeDiscord({}).fetch)),
    ).rejects.toThrow(/still a draft/u)
  })

  it('prints the message without calling Discord on a dry run', async () => {
    writeRelease(appRelease('1.0.0'))
    const discord = fakeDiscord({})
    await runAnnouncementCli(
      [...args(), '--dry-run'],
      { DISCORD_RELEASE_PINGS_ROLE_ID: ROLE_ID },
      dependencies(discord.fetch),
    )
    expect(discord.calls).toEqual([])
    expect(JSON.parse(log.join('\n'))).toMatchObject([
      { embeds: [{ title: 'OpenWaggle 1.0.0' }] },
      { content: `<@&${ROLE_ID}> OpenWaggle 1.0.0 is out.` },
    ])
  })

  it('records a notice when a Stable version has no Release pings role to ping', async () => {
    writeRelease(appRelease('1.0.0'))
    const discord = fakeDiscord({})
    const { DISCORD_RELEASE_PINGS_ROLE_ID: _role, ...withoutRole } = env
    await runAnnouncementCli(args(), withoutRole, dependencies(discord.fetch))
    expect(log[0]).toBe('::notice::No Release pings role is configured, so v1.0.0 pings nobody.')
    expect(discord.messages).toHaveLength(1)
  })
})
