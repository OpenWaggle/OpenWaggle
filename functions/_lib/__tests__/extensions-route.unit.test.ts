import { describe, expect, it } from 'vitest'
import {
  type ExtensionDirectory,
  EXTENSIONS_DIRECTORY_LIMITS,
  EXTENSIONS_DIRECTORY_PATH,
} from '../../../src/shared/extensions-directory/contract'
import type { KeyValueGetOptions } from '../cloudflare'
import { EXTENSIONS_LIST_KEY } from '../extensions-route'
import { handleStatisticsRequest } from '../handler'
import {
  backgroundTasks,
  environment,
  MemoryKeyValueStore,
  statisticsRequest,
  testDependencies,
} from './test-support'

const TOKEN = 'extensions-list-token-0123456789'

/** A store that records how each read asked to be served. */
class ReadRecordingStore extends MemoryKeyValueStore {
  readonly reads: (KeyValueGetOptions | undefined)[] = []

  override async get(key: string, options?: KeyValueGetOptions) {
    this.reads.push(options)
    return super.get(key)
  }
}

const LIST = {
  formatVersion: 1,
  generatedAt: '2026-12-21T09:00:00.000Z',
  entries: [
    {
      id: 'obsidian-vault',
      name: 'Obsidian vault',
      description: 'Notes in an Obsidian vault.',
      author: 'OpenWaggle',
      category: 'memory',
      version: '1.0.0',
      source: { kind: 'npm', packageName: '@openwaggle/obsidian-vault' },
      repository: 'https://github.com/OpenWaggle/OpenWaggle',
      stars: 12,
      monthlyDownloads: 340,
      updatedAt: '2026-12-20T10:00:00.000Z',
      publishedAt: '2026-12-01T10:00:00.000Z',
      label: 'by-openwaggle',
    },
  ],
} satisfies ExtensionDirectory

function listRequest(
  method: string,
  init: { body?: string; token?: string | null; origin?: string; headers?: object } = {},
) {
  const { body, token = TOKEN, origin, headers = {} } = init
  return statisticsRequest(EXTENSIONS_DIRECTORY_PATH, {
    method,
    ...(body === undefined ? {} : { body }),
    headers: {
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
      ...(origin === undefined ? {} : { Origin: origin }),
      ...headers,
    },
  })
}

async function send(request: Request, overrides: object = {}) {
  const test = testDependencies()
  const background = backgroundTasks()
  const response = await handleStatisticsRequest(
    request,
    environment({ EXTENSIONS_LIST_TOKEN: TOKEN, ...overrides }),
    background.tasks,
    test.dependencies,
  )
  await background.settle()
  const text = await response.text()
  return { ...test, response, text }
}

describe('GET /api/v1/extensions', () => {
  it('serves the stored list as public JSON to anyone, browsers included', async () => {
    const store = new MemoryKeyValueStore()
    await store.put(EXTENSIONS_LIST_KEY, JSON.stringify(LIST))
    const { response, text, requests, lines } = await send(
      listRequest('GET', { token: null, origin: 'https://openwaggle.ai' }),
      { EXTENSIONS_KV: store },
    )

    expect(response.status).toBe(200)
    expect(JSON.parse(text)).toEqual(LIST)
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    // Every Browse view and website visit reads it, so only the log line records a read.
    expect(requests).toEqual([])
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      path: EXTENSIONS_DIRECTORY_PATH,
      outcome: 'accepted',
      status: 200,
    })
  })

  it.each([
    ['nothing was published yet', { EXTENSIONS_KV: new MemoryKeyValueStore() }, 404],
    ['the KV namespace is not bound', {}, 503],
  ])('answers without a list when %s', async (_case, overrides, status) => {
    const { response, text, requests } = await send(listRequest('GET', { token: null }), overrides)

    expect(response.status).toBe(status)
    expect(requests).toEqual([])
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(JSON.parse(text)).toHaveProperty('error')
  })

  it('answers other methods with 405 and names those it serves', async () => {
    const { response, requests } = await send(listRequest('POST', { body: JSON.stringify(LIST) }))

    expect(response.status).toBe(405)
    expect(requests).toEqual([])
    expect(response.headers.get('Allow')).toBe('GET, HEAD, PUT')
  })

  // Round-3 review: HEAD got a 405, and every read went to KV's central store.
  it.each([
    ['GET', JSON.stringify(LIST)],
    ['HEAD', ''],
  ])('answers %s from a read KV may cache for a minute', async (method, body) => {
    const store = new ReadRecordingStore()
    await store.put(EXTENSIONS_LIST_KEY, JSON.stringify(LIST))
    const { response, text } = await send(listRequest(method, { token: null }), {
      EXTENSIONS_KV: store,
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    expect(text).toBe(body)
    expect(store.reads).toEqual([{ cacheTtl: 60 }])
  })
})

describe('PUT /api/v1/extensions', () => {
  it('stores a valid list, which the next GET serves', async () => {
    const store = new MemoryKeyValueStore()
    const put = await send(listRequest('PUT', { body: JSON.stringify(LIST) }), {
      EXTENSIONS_KV: store,
    })

    expect(put.response.status).toBe(200)
    expect(JSON.parse(put.text)).toEqual({ stored: 1 })
    expect(store.writes).toEqual([EXTENSIONS_LIST_KEY])
    expect(put.requests).toEqual([])

    const get = await send(listRequest('GET', { token: null }), { EXTENSIONS_KV: store })
    expect(JSON.parse(get.text)).toEqual(LIST)
  })

  it.each([
    ['a browser origin', { origin: 'https://evil.example' }, 403, 'origin'],
    ['an opaque browser origin', { origin: 'null' }, 403, 'origin'],
    ['no token', { token: null }, 401, 'authorization'],
    ['a wrong token', { token: 'wrong' }, 401, 'authorization'],
  ])('refuses %s and stores nothing', async (_case, init, status, field) => {
    const store = new MemoryKeyValueStore()
    const { response, lines, requests } = await send(
      listRequest('PUT', { body: JSON.stringify(LIST), ...init }),
      { EXTENSIONS_KV: store },
    )

    expect(response.status).toBe(status)
    // The list route sends no endpoint.request event, whatever the outcome: only its log line.
    expect(requests).toEqual([])
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ outcome: 'rejected', field })
    expect(store.writes).toEqual([])
  })

  it.each([
    ['the token is not set', { EXTENSIONS_LIST_TOKEN: ' ' }, 'EXTENSIONS_LIST_TOKEN is not set'],
    ['the KV namespace is not bound', {}, 'EXTENSIONS_KV is not bound'],
  ])('answers 503 skipped when %s, so the job warns', async (_case, overrides, skipped) => {
    const { response, text } = await send(
      listRequest('PUT', { body: JSON.stringify(LIST) }),
      overrides,
    )

    expect(response.status).toBe(503)
    expect(JSON.parse(text)).toEqual({ skipped })
  })

  it.each([
    ['not JSON', '{"formatVersion":', 400, 'the list is not JSON'],
    [
      'an entry with an unknown category',
      JSON.stringify({ ...LIST, entries: [{ ...LIST.entries[0], category: 'games' }] }),
      400,
      'entries[0].category is not a listed category',
    ],
    [
      'a newer format',
      JSON.stringify({ ...LIST, formatVersion: 2 }),
      400,
      'formatVersion must be 1',
    ],
    [
      'over the byte limit',
      JSON.stringify({ ...LIST, padding: 'x'.repeat(EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES) }),
      413,
      'the list is too large',
    ],
  ])('refuses a body that is %s and keeps the stored list', async (_case, body, status, error) => {
    const store = new MemoryKeyValueStore()
    await store.put(EXTENSIONS_LIST_KEY, JSON.stringify(LIST))
    const { response, text } = await send(listRequest('PUT', { body }), { EXTENSIONS_KV: store })

    expect(response.status).toBe(status)
    expect(JSON.parse(text)).toEqual({ error })
    expect(store.writes).toEqual([EXTENSIONS_LIST_KEY])
    expect(JSON.parse((await store.get(EXTENSIONS_LIST_KEY)) ?? '')).toEqual(LIST)
  })
})
