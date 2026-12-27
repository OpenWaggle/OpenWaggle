import { Schema } from '@shared/schema'
import { describe, expect, it, vi } from 'vitest'
import { createPullMemory, type PullMemory } from '../source-driver-pull-memory'
import { PullSchema } from '../source-driver-schemas'
import { json, pathOf, type RecordedRequest, T0, TARGET } from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, sourceDriver } from './source-replies'

/*
 * The driver's memory of held requests (#702 PR 5, review 3): its key named no account, so another
 * account's "visible" was reused after a token change, and a write's read-back joined a read of the
 * pull started before the write and answered the state from before it.
 */

const REMEMBERED_MS = 60_000
const MAX_REMEMBERED = 500

/** A read of the pull that finds it held or visible. */
function found(held: boolean) {
  const value = Schema.decodeUnknownSync(PullSchema)(
    pull({ moderation: held ? 'screening' : 'visible' }),
  )
  return async () => ({ ok: true, value }) as const
}

function remember(view: PullMemory, target: typeof TARGET, held: boolean) {
  return view.read(target, found(held))
}

/** A read of the pull that answers when the test says. */
function slowRead() {
  let answer: (held: boolean) => void = () => undefined
  const read = () =>
    new Promise<boolean>((resolve) => (answer = resolve)).then((held) => found(held)())
  return { read, answer: (held: boolean) => answer(held) }
}

function clock() {
  const time = { now: T0 }
  return { time, memory: createPullMemory(() => time.now) }
}

describe("the TanStack Source driver's pull memory", () => {
  // source-driver-pull-memory.ts keyOf named host, owner, repository and number only.
  it("keeps each account's answer to itself", async () => {
    const { memory } = clock()

    await remember(memory.as('account:mona', false), TARGET, false)

    expect(memory.as('account:mona', false).held(TARGET)).toBe(false)
    expect(memory.as('account:octo', false).held(TARGET)).toBeNull()
  })

  it('forgets an answer a minute after the read', async () => {
    const { time, memory } = clock()
    const view = memory.as('account:mona', false)

    await remember(view, TARGET, true)
    time.now = T0 + REMEMBERED_MS
    expect(view.held(TARGET)).toBe(true)
    time.now = T0 + REMEMBERED_MS + 1
    expect(view.held(TARGET)).toBeNull()
  })

  it('keeps 500 requests at most, forgetting the oldest first', async () => {
    const { memory } = clock()
    const view = memory.as('account:mona', false)
    const target = (number: number) => ({ ...TARGET, number })

    for (let number = 1; number <= MAX_REMEMBERED + 1; number += 1) {
      await remember(view, target(number), false)
    }

    expect(view.held(target(1))).toBeNull()
    expect(view.held(target(2))).toBe(false)
    expect(view.held(target(MAX_REMEMBERED + 1))).toBe(false)
  })

  it("lets a write's read join no read started before it, and a write forget the request", async () => {
    const { memory } = clock()
    const reader = memory.as('account:mona', false)
    const before = vi.fn(() => new Promise<never>(() => undefined))
    const after = vi.fn(async () => ({ ok: false, code: 'unknown', message: 'read' }) as const)

    void reader.read(TARGET, before)
    await remember(memory.as('account:other', false), TARGET, false)
    await memory.as('account:mona', true).read(TARGET, after)
    memory.forget(TARGET)()
    await reader.read(TARGET, after)

    expect(before).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledTimes(2)
    expect(reader.held(TARGET)).toBeNull()
    expect(memory.as('account:other', false).held(TARGET)).toBeNull()
  })

  // source-driver-pull-memory.ts dropped an expired answer only at the 500 cap, so an account key,
  // which can be a token's hash, stayed in memory however old.
  it('drops an expired answer when the next is remembered', async () => {
    const { time, memory } = clock()
    const view = memory.as('token:0f1e', false)
    const other = { ...TARGET, number: 8 }

    await remember(view, TARGET, true)
    time.now = T0 + REMEMBERED_MS + 1
    await remember(view, other, false)
    // Back within the first answer's minute: only an answer still in memory would show.
    time.now = T0
    expect(view.held(TARGET)).toBeNull()
    expect(view.held(other)).toBe(false)
  })

  // source-driver-pull-memory.ts remembered a read's answer whenever it came, so a read under way
  // when a write began kept its answer from before the write for a minute after it.
  it('remembers nothing of a read a write began during', async () => {
    const { memory } = clock()
    const view = memory.as('account:mona', false)
    const slow = slowRead()

    const reading = view.read(TARGET, slow.read)
    const ended = memory.forget(TARGET)
    slow.answer(false)
    await reading
    ended()

    expect(view.held(TARGET)).toBeNull()
  })

  it('remembers nothing of a read started during a write, and lets no later read join it', async () => {
    const { memory } = clock()
    const view = memory.as('account:mona', false)
    const during = slowRead()
    const ended = memory.forget(TARGET)

    const reading = view.read(TARGET, during.read)
    ended()
    const after = vi.fn(found(true))
    const later = view.read(TARGET, after)
    during.answer(false)
    await Promise.all([reading, later])

    expect(after).toHaveBeenCalledOnce()
    expect(view.held(TARGET)).toBe(true)

    const quick = memory.forget(TARGET)
    await view.read(TARGET, found(false))
    quick()
    expect(view.held(TARGET)).toBeNull()
  })
})

describe("a TanStack Source write's read-back", () => {
  // source-driver-actions.ts detailAfterWrite read the pull through the memory, which handed it a
  // read of the pull still under way from before the close.
  it('reads the pull after the write, not a read from before it', async () => {
    let pullReads = 0
    let openRead: (response: Response) => void = () => undefined
    const route = (request: RecordedRequest) => {
      const path = pathOf(request)
      if (request.method === 'PATCH') return json({})
      if (path === '/repos/acme/app/pulls/7') {
        pullReads += 1
        if (pullReads === 1) return new Promise<Response>((resolve) => (openRead = resolve))
        return json(pull({ state: 'closed' }))
      }
      if (path.endsWith('/check-runs')) return json(checkRuns())
      if (path.endsWith('/checks')) return json(mergeChecks())
      return json(files())
    }
    const { driver } = sourceDriver(Array.from({ length: 20 }, () => route))

    const summary = driver.summary(TARGET)
    await vi.waitFor(() => expect(pullReads).toBe(1))
    const closed = await driver.runAction?.(TARGET, { action: 'close' })
    openRead(json(pull()))
    await summary

    expect(closed).toMatchObject({ ok: true, value: { state: 'closed' } })
  })

  // tanstack-source-change-request-driver.ts never ended the write in the memory, so no read of the
  // request was remembered after it and every section read the pull again.
  it('remembers the reads that come after the write has ended', async () => {
    const route = (request: RecordedRequest) => {
      const path = pathOf(request)
      if (request.method === 'PATCH') return json({})
      if (path === '/repos/acme/app/pulls/7') return json(pull({ state: 'closed' }))
      if (path.endsWith('/check-runs')) return json(checkRuns())
      if (path.endsWith('/checks')) return json(mergeChecks())
      return json(files())
    }
    const { driver, requests } = sourceDriver(Array.from({ length: 20 }, () => route))

    await driver.runAction?.(TARGET, { action: 'close' })
    const before = requests.length
    await driver.diffFiles?.(TARGET, null)
    await driver.diffFiles?.(TARGET, null)

    const pullReads = requests.slice(before).map(pathOf)
    expect(pullReads.filter((path) => path === '/repos/acme/app/pulls/7')).toHaveLength(1)
  })
})
