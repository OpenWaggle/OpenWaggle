import { describe, expect, it } from 'vitest'
import { serializeBufferEntry } from '../buffer-entry'
import type { KeyValueListOptions, KeyValuePutOptions, KeyValueStore } from '../cloudflare'
import { FLUSH_MANIFEST_KEY } from '../flush-manifest'
import { periodEntries, periodKey } from '../flush-periods'
import {
  aggregatedRecords,
  BATCH_URL,
  bufferRequests,
  flush,
  type PublishedRecord,
  publishedCount,
  totalCount,
} from './flush-test-support'
import { MemoryKeyValueStore, testUuid } from './test-support'

/** `store`, refusing every write of a period entry, as during a KV incident. */
class PeriodRefusingStore implements KeyValueStore {
  private readonly store: MemoryKeyValueStore

  constructor(store: MemoryKeyValueStore) {
    this.store = store
  }

  get(key: string) {
    return this.store.get(key)
  }

  async put(key: string, value: string, options?: KeyValuePutOptions) {
    if (key.startsWith('period:')) throw new Error('KV write failed')
    await this.store.put(key, value, options)
  }

  delete(key: string) {
    return this.store.delete(key)
  }

  list(options?: KeyValueListOptions) {
    return this.store.list(options)
  }
}

/** A Wednesday whose ISO week, 21 to 27 September 2026, and month have both ended and aged. */
const DAY = '2026-09-23'
const WEEK = '2026-09-21'
const MONTH = '2026-09-01'
/** A day of the current week, which has not ended. */
const THIS_WEEK_DAY = '2026-10-01'

function active(firstThisWeek: boolean, firstThisMonth: boolean, installAge = '0-7d') {
  return {
    name: 'install.active',
    day: DAY,
    properties: {
      first_this_week: firstThisWeek,
      first_this_month: firstThisMonth,
      install_age: installAge,
      entry_points: ['app'],
      extensions_enabled: '0',
    },
  }
}

const NEW = { name: 'install.new', day: DAY, properties: {} }
const ONBOARDING = {
  name: 'install.onboarding',
  day: DAY,
  properties: {
    provider_within_first_day: true,
    run_within_first_day: true,
    project_within_first_day: false,
  },
}

function periodKeys(store: MemoryKeyValueStore) {
  return [...store.entries.keys()].filter((key) => key.startsWith('period:'))
}

/**
 * Calls the flush as the workflow does, until nothing is left or a call made no progress, and
 * returns the records.
 */
async function drain(store: MemoryKeyValueStore) {
  const records: PublishedRecord[] = []
  for (let call = 0; call < 10; call += 1) {
    const { body, requests } = await flush(store)
    if (requests.some(({ url }) => url === BATCH_URL)) records.push(...aggregatedRecords(requests))
    const progressed = body.processed > 0 || body.cleaned > 0
    if (body.remaining === 0 || !progressed) return { records }
  }
  throw new Error('the flush did not finish')
}

describe('weekly and monthly totals', () => {
  it('publishes exact weekly and monthly actives from two installs, filed on the first day', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 2, DAY, (index) =>
      index === 0 ? [active(true, true), NEW, ONBOARDING] : [active(true, false, '31-90d')],
    )

    const { records } = await drain(store)

    const daily = records.filter((record) => record.timestamp === `${DAY}T12:00:00Z`)
    expect(publishedCount(daily, 'install.active', '_count', '1')).toBe(2)
    expect(daily.some((record) => record.properties.field === 'install_age')).toBe(false)
    expect(daily.some((record) => record.properties.field === 'first_this_week')).toBe(false)
    expect(publishedCount(records, 'weekly.install.active', '_count', '1')).toBe(2)
    expect(records.some((record) => record.event === 'weekly.install.new')).toBe(false)
    expect(publishedCount(records, 'weekly.install.onboarding', '_count', '1')).toBe(1)
    expect(publishedCount(records, 'monthly.install.active', '_count', '1')).toBe(1)
    // Two installs are too few for a breakdown.
    expect(records.some((record) => record.properties.field === 'install_age')).toBe(false)
    const filed = (event: string) => records.find((record) => record.event === event)?.timestamp
    expect(filed('weekly.install.active')).toBe(`${WEEK}T12:00:00Z`)
    expect(filed('monthly.install.active')).toBe(`${MONTH}T12:00:00Z`)
    expect(periodKeys(store)).toEqual([])
  })

  it('publishes a weekly breakdown once five installs of the week share a value', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 10, DAY, (index) => [
      active(true, false, index < 5 ? '0-7d' : '>365d'),
      ONBOARDING,
    ])

    const { records } = await drain(store)

    expect(publishedCount(records, 'weekly.install.active', 'install_age', '0-7d')).toBe(5)
    expect(publishedCount(records, 'weekly.install.active', 'install_age', '>365d')).toBe(5)
    const onboarded = 'weekly.install.onboarding'
    expect(publishedCount(records, onboarded, 'run_within_first_day', 'true')).toBe(10)
    expect(publishedCount(records, 'install.onboarding', 'run_within_first_day', 'true')).toBe(
      undefined,
    )
    expect(publishedCount(records, 'install.onboarding', 'os', 'darwin')).toBe(10)
  })

  it('holds the period entries of a week that has not ended', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 5, THIS_WEEK_DAY, () => [
      { ...active(true, false), day: THIS_WEEK_DAY },
    ])

    const { records } = await drain(store)

    expect(publishedCount(records, 'install.active', '_count', '1')).toBe(5)
    expect(records.some((record) => record.event.startsWith('weekly.'))).toBe(false)
    const next = await flush(store)
    expect(next.body).toMatchObject({ processed: 0, remaining: 0, held: 5 })
    expect(next.requests).toEqual([])
    expect(periodKeys(store)).toHaveLength(5)
    expect(periodKeys(store).every((key) => key.startsWith(`period:week:2026-09-28:`))).toBe(true)
  })

  it('lists weeks apart from months, so a large current month cannot hide an ended week', async () => {
    const store = new MemoryKeyValueStore({ pageSize: 2 })
    // Five pages of two keys hold ten; the current month alone has twelve.
    for (let index = 0; index < 12; index += 1) {
      const entry = periodEntries({
        day: THIS_WEEK_DAY,
        counts: [['install.active', 'first_this_month', 'true', 1]],
        sums: [],
      })[0]?.entry
      if (entry === undefined) throw new Error('expected a month entry')
      await store.put(
        periodKey('month', '2026-10-01', testUuid(500 + index)),
        serializeBufferEntry(entry),
      )
    }
    await bufferRequests(store, 1, DAY, () => [active(true, false)])

    const { records } = await drain(store)

    expect(publishedCount(records, 'weekly.install.active', '_count', '1')).toBe(1)
    expect(periodKeys(store).filter((key) => key.startsWith('period:month:'))).toHaveLength(12)
  })

  it('resends a week whose batch failed from its manifest, once', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 1, DAY, () => [active(true, false)])
    const day = await flush(store)
    expect(day.body).toMatchObject({ processed: 1 })

    const failed = await flush(store, {
      respond: (url) => new Response(null, { status: url === BATCH_URL ? 500 : 200 }),
    })
    expect(failed.result.response.status).toBe(502)
    expect(store.entries.get(FLUSH_MANIFEST_KEY)?.value).toContain(`"day":"${WEEK}"`)

    const { records } = await drain(store)
    expect(totalCount(records, 'weekly.install.active', '_count', '1')).toBe(1)
    expect(store.entries.has(FLUSH_MANIFEST_KEY)).toBe(false)
    expect(periodKeys(store)).toEqual([])
  })

  it('adds a late report to a week already published, in a batch of its own', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 1, DAY, () => [active(true, false)])
    const first = await drain(store)
    expect(totalCount(first.records, 'weekly.install.active', '_count', '1')).toBe(1)

    await bufferRequests(store, 1, DAY, () => [active(true, false)])
    const late = await drain(store)

    expect(totalCount(late.records, 'weekly.install.active', '_count', '1')).toBe(1)
    const uuids = (records: readonly PublishedRecord[]) =>
      records.filter(({ event }) => event === 'weekly.install.active').map(({ uuid }) => uuid)
    expect(uuids(late.records)).not.toEqual(uuids(first.records))
    expect(periodKeys(store)).toEqual([])
  })

  it('writes the same period entries again when a failed batch is resent', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 3, DAY, () => [active(true, true)])

    const failed = await flush(store, {
      respond: (url) => new Response(null, { status: url === BATCH_URL ? 500 : 200 }),
    })
    expect(failed.result.response.status).toBe(502)
    const written = periodKeys(store).toSorted()
    expect(written).toHaveLength(6)

    const { records } = await drain(store)
    expect(totalCount(records, 'weekly.install.active', '_count', '1')).toBe(3)
    expect(totalCount(records, 'monthly.install.active', '_count', '1')).toBe(3)
    expect(store.writes.filter((key) => written.includes(key))).toHaveLength(12)
  })

  it('refuses to send a day whose period entries could not be stored', async () => {
    const store = new MemoryKeyValueStore()
    await bufferRequests(store, 1, DAY, () => [active(true, false)])

    const { result, requests } = await flush(new PeriodRefusingStore(store))

    expect(result.response.status).toBe(503)
    expect(requests.some(({ url }) => url === BATCH_URL)).toBe(false)
    expect(store.entries.has(FLUSH_MANIFEST_KEY)).toBe(true)
  })
})
