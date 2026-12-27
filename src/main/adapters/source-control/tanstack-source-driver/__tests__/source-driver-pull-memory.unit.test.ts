import { describe, expect, it, vi } from 'vitest'
import { createPullMemory } from '../source-driver-pull-memory'
import { json, pathOf, type RecordedRequest, T0, TARGET } from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, sourceDriver } from './source-replies'

/*
 * The driver's memory of held requests (#702 PR 5, review 3): its key named no account, so another
 * account's "visible" was reused after a token change, and a write's read-back joined a read of the
 * pull started before the write and answered the state from before it.
 */

const REMEMBERED_MS = 60_000
const MAX_REMEMBERED = 500

function clock() {
  const time = { now: T0 }
  return { time, memory: createPullMemory(() => time.now) }
}

describe("the TanStack Source driver's pull memory", () => {
  // source-driver-pull-memory.ts keyOf named host, owner, repository and number only.
  it("keeps each account's answer to itself", () => {
    const { memory } = clock()

    memory.as('account:mona', false).remember(TARGET, false)

    expect(memory.as('account:mona', false).held(TARGET)).toBe(false)
    expect(memory.as('account:octo', false).held(TARGET)).toBeNull()
  })

  it('forgets an answer a minute after the read', () => {
    const { time, memory } = clock()
    const view = memory.as('account:mona', false)

    view.remember(TARGET, true)
    time.now = T0 + REMEMBERED_MS
    expect(view.held(TARGET)).toBe(true)
    time.now = T0 + REMEMBERED_MS + 1
    expect(view.held(TARGET)).toBeNull()
  })

  it('keeps 500 requests at most, forgetting the oldest first', () => {
    const { memory } = clock()
    const view = memory.as('account:mona', false)
    const target = (number: number) => ({ ...TARGET, number })

    for (let number = 1; number <= MAX_REMEMBERED + 1; number += 1) {
      view.remember(target(number), false)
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
    reader.remember(TARGET, false)
    await memory.as('account:mona', true).read(TARGET, after)
    memory.forget(TARGET)
    await reader.read(TARGET, after)

    expect(before).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledTimes(2)
    expect(reader.held(TARGET)).toBeNull()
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
})
