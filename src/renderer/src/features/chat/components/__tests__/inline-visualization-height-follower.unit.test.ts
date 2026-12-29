import { describe, expect, it } from 'vitest'
import {
  createHeightFollower,
  type HeightFollowerClock,
} from '../inline-visualization-height-follower'

function fakeClock() {
  let time = 0
  let nextId = 1
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>()
  const clock: HeightFollowerClock = {
    now: () => time,
    setTimer: (run, delayMs) => {
      const id = nextId
      nextId += 1
      timers.set(id, { at: time + delayMs, run })
      return id
    },
    clearTimer: (id) => {
      if (typeof id === 'number') timers.delete(id)
    },
  }
  const advance = (ms: number) => {
    const target = time + ms
    const nextDue = () =>
      [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .toSorted(([, left], [, right]) => left.at - right.at)[0]
    let due = nextDue()
    while (due) {
      timers.delete(due[0])
      time = due[1].at
      due[1].run()
      due = nextDue()
    }
    time = target
  }
  return { clock, advance }
}

function follow(initial = 320) {
  const { clock, advance } = fakeClock()
  const applied: number[] = []
  const follower = createHeightFollower(initial, (height) => applied.push(height), clock)
  return { follower, advance, applied }
}

describe('inline visualization height follower', () => {
  it('follows a page that settles', () => {
    const { follower, advance, applied } = follow()

    follower.report(400)
    advance(500)
    follower.report(380)
    advance(500)
    follower.report(380)

    expect(applied).toEqual([400, 380])
  })

  it('holds a page that grows every time its frame grows, then applies its height once it is quiet', () => {
    const { follower, advance, applied } = follow()

    // A page sized from the viewport: each growth of the frame makes it ask for more.
    for (let step = 1; step <= 60; step += 1) {
      follower.report(320 + step * 50)
      advance(16)
    }

    // Held well before the page reaches its cap: the first growths followed, the rest held.
    expect(applied.length).toBeLessThan(10)
    expect(applied.at(-1)).toBeLessThan(320 + 60 * 50)
    const heldAt = applied.length

    advance(1_000)

    expect(applied).toHaveLength(heldAt + 1)
    expect(applied.at(-1)).toBe(320 + 60 * 50)
  })

  it('holds a page that flips between two heights', () => {
    const { follower, advance, applied } = follow()

    for (let step = 0; step < 40; step += 1) {
      follower.report(step % 2 === 0 ? 500 : 460)
      advance(16)
    }

    expect(applied.length).toBeLessThan(8)
  })

  it('releases a held page when it goes quiet, and follows it again afterwards', () => {
    const { follower, advance, applied } = follow()
    for (let step = 1; step <= 30; step += 1) {
      follower.report(320 + step * 50)
      advance(16)
    }
    advance(1_000)
    const releasedAt = applied.length

    follower.report(900)

    expect(applied).toHaveLength(releasedAt + 1)
    expect(applied.at(-1)).toBe(900)
  })

  it('does not hold a page that grows in slow steps, such as content a person reveals', () => {
    const { follower, advance, applied } = follow()

    for (let step = 1; step <= 20; step += 1) {
      follower.report(320 + step * 40)
      advance(1_500)
    }

    expect(applied).toHaveLength(20)
  })

  it('starts over after a reset', () => {
    const { follower, advance, applied } = follow()
    for (let step = 1; step <= 30; step += 1) {
      follower.report(320 + step * 50)
      advance(16)
    }

    follower.reset(320)
    advance(2_000)
    follower.report(500)

    expect(applied.at(-1)).toBe(500)
  })
})
