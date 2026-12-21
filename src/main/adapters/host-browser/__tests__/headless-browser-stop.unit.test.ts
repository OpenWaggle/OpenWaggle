import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { Effect, Fiber } from 'effect'
import * as Option from 'effect/Option'
import type { Browser } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import {
  clickHeadlessBrowserPage,
  evaluateInHeadlessBrowserPage,
  scrollHeadlessBrowserPage,
  typeIntoHeadlessBrowserPage,
} from '../headless-browser-page-actions'
import { makeHeadlessBrowserPool, openHeadlessBrowserTab } from '../headless-browser-pool'
import type { HeadlessBrowserSession, HeadlessBrowserTab } from '../headless-browser-tabs'
import type { HostBrowserInstallShape } from '../host-browser-install'
import { EXECUTABLE, FakeBrowser, scope } from './headless-browser-test-harness'

/*
 * Review round 2 of #663: Stop did not stop a headless action. It ran on to its own timeout, up to
 * a minute, and could still click after Stop, while its timeline entry stayed "running".
 */
describe('Stop on a Host headless browser action', () => {
  it('ends the action at once, marks it interrupted, and aborts its signal', async () => {
    const pool = makeHeadlessBrowserPool({
      install: fromPartial<HostBrowserInstallShape>({
        installed: Effect.succeed(Option.some(EXECUTABLE)),
        executable: () => Effect.succeed(EXECUTABLE),
      }),
      canLaunch: Effect.void,
      launch: () => Effect.sync(() => fromAny<Browser, FakeBrowser>(new FakeBrowser())),
    })
    const session = await Effect.runPromise(pool.sessionFor(scope))
    const tab = await openHeadlessBrowserTab(session)
    const received: AbortSignal[] = []

    const action = Effect.runFork(
      pool.onTab(scope, {}, 'click', (_session, _tab, signal) => {
        received.push(signal)
        // An element that never becomes clickable: Playwright would wait out its timeout.
        return new Promise<void>(() => undefined)
      }),
    )
    await vi.waitFor(() => expect(received).toHaveLength(1))
    await Effect.runPromise(Fiber.interrupt(action))

    expect(tab.actions.at(-1)?.status).toBe('interrupted')
    expect(received[0]?.aborted).toBe(true)
  })

  it('never clicks an element that becomes clickable after Stop', async () => {
    let clickable: () => void = () => undefined
    let clicks = 0
    const locator = {
      click: (options: { readonly trial?: boolean }) => {
        if (options.trial === true) {
          return new Promise<void>((resolve) => {
            clickable = resolve
          })
        }
        clicks += 1
        return Promise.resolve()
      },
    }
    const tab = fromPartial<HeadlessBrowserTab>({ page: fromAny({ locator: () => locator }) })
    const stop = new AbortController()

    const clicking = clickHeadlessBrowserPage(tab, { selector: '#later' }, stop.signal)
    stop.abort()
    await expect(clicking).rejects.toThrow()
    clickable()
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(clicks).toBe(0)
  })

  it('lands no click that was still waiting when Stop came', async () => {
    const stop = new AbortController()
    let landedAfterStop = 0
    const land = () => {
      if (stop.signal.aborted) landedAfterStop += 1
    }
    const locator = {
      click: (options: { readonly trial?: boolean }) => {
        if (options.trial === true) return Promise.resolve()
        // Review 2: a click that waits for its element again. Stop comes while it waits, and
        // Playwright would still click once the element is ready.
        stop.abort()
        return new Promise<void>((resolve) =>
          setTimeout(() => {
            land()
            resolve()
          }, 1),
        )
      },
      boundingBox: () => Promise.resolve({ x: 0, y: 0, width: 10, height: 10 }),
    }
    // A mouse click acts as it is called, so it lands after Stop only if called after Stop.
    const mouse = { click: () => Promise.resolve(land()) }
    const tab = fromPartial<HeadlessBrowserTab>({
      page: fromAny({ locator: () => locator, mouse }),
    })

    await clickHeadlessBrowserPage(tab, { selector: '#ready' }, stop.signal).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(landedAfterStop).toBe(0)
  })

  it('takes no further typing step after Stop during the first key press', async () => {
    let selected: () => void = () => undefined
    const keys: string[] = []
    const keyboard = {
      press: (key: string) => {
        keys.push(key)
        return key === 'ControlOrMeta+A'
          ? new Promise<void>((resolve) => {
              selected = resolve
            })
          : Promise.resolve()
      },
      insertText: (text: string) => {
        keys.push(`text:${text}`)
        return Promise.resolve()
      },
    }
    const tab = fromPartial<HeadlessBrowserTab>({ page: fromAny({ keyboard }) })
    const stop = new AbortController()

    const typing = typeIntoHeadlessBrowserPage(tab, { text: 'new', clear: true }, stop.signal)
    await vi.waitFor(() => expect(keys).toEqual(['ControlOrMeta+A']))
    stop.abort()
    await expect(typing).rejects.toThrow()
    selected()
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(keys).toEqual(['ControlOrMeta+A'])
  })

  it('never clicks once Stop comes after the element was found clickable', async () => {
    const waits: (() => void)[] = []
    let clicks = 0
    /** A Playwright call that waits until the test lets it go, then does `land`. */
    const waiting = <A>(value: A, land: () => void = () => undefined) =>
      new Promise<A>((resolve) => {
        waits.push(() => {
          land()
          resolve(value)
        })
      })
    const locator = {
      click: (options: { readonly trial?: boolean }) =>
        options.trial === true ? Promise.resolve() : waiting(undefined, () => (clicks += 1)),
      boundingBox: () => waiting({ x: 0, y: 0, width: 10, height: 10 }),
    }
    const mouse = { click: () => Promise.resolve(void (clicks += 1)) }
    const tab = fromPartial<HeadlessBrowserTab>({
      page: fromAny({ locator: () => locator, mouse }),
    })
    const stop = new AbortController()

    const clicking = clickHeadlessBrowserPage(tab, { selector: '#moving' }, stop.signal)
    // The element was clickable; the action's next call waits for it again.
    await vi.waitFor(() => expect(waits).toHaveLength(1))
    stop.abort()
    for (const release of waits) release()
    await expect(clicking).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 10))

    // Review 1 of the rev 4 fixes: the locator's own click waited again, outside Stop, and landed.
    expect(clicks).toBe(0)
  })

  it('never types into a field once Stop comes after the field was found', async () => {
    const waits: (() => void)[] = []
    const landed: string[] = []
    const waiting = <A>(value: A, land: () => void = () => undefined) =>
      new Promise<A>((resolve) => {
        waits.push(() => {
          land()
          resolve(value)
        })
      })
    const element = {
      isEditable: () => Promise.resolve(true),
      focus: () => Promise.resolve(void landed.push('focus')),
      dispose: () => Promise.resolve(),
    }
    const locator = {
      first: () => ({ waitFor: () => Promise.resolve() }),
      fill: (text: string) => waiting(undefined, () => landed.push(`fill:${text}`)),
      focus: () => waiting(undefined, () => landed.push('focus')),
      elementHandle: () => waiting(element),
    }
    const keyboard = {
      press: (key: string) => Promise.resolve(void landed.push(key)),
      insertText: (text: string) => Promise.resolve(void landed.push(`text:${text}`)),
    }
    const tab = fromPartial<HeadlessBrowserTab>({
      page: fromAny({ locator: () => locator, keyboard }),
    })
    const stop = new AbortController()

    const typing = typeIntoHeadlessBrowserPage(
      tab,
      { selector: '#field', text: 'new', clear: true },
      stop.signal,
    )
    await vi.waitFor(() => expect(waits).toHaveLength(1))
    stop.abort()
    for (const release of waits) release()
    await expect(typing).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(landed).toEqual([])
  })

  it('never scrolls an element that appears after Stop', async () => {
    let found: (element: unknown) => void = () => undefined
    const scrolled: string[] = []
    const element = {
      evaluate: () => Promise.resolve(void scrolled.push('element')),
      dispose: () => Promise.resolve(),
    }
    const locator = {
      elementHandle: () =>
        new Promise((resolve) => {
          found = resolve
        }),
      evaluate: () =>
        new Promise<void>((resolve) => {
          found = () => {
            scrolled.push('locator')
            resolve()
          }
        }),
    }
    const tab = fromPartial<HeadlessBrowserTab>({ page: fromAny({ locator: () => locator }) })
    const stop = new AbortController()

    const scrolling = scrollHeadlessBrowserPage(
      tab,
      { selector: '#later', deltaY: 100 },
      stop.signal,
    )
    stop.abort()
    // Review 1 of the rev 4 fixes: the scroll waited up to 30 s for its element, outside Stop.
    await expect(scrolling).rejects.toThrow()
    found(element)
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(scrolled).toEqual([])
  })

  it('runs none of an expression when Stop comes after it compiled', async () => {
    const stop = new AbortController()
    const sent: string[] = []
    const cdp = {
      send: (method: string) => {
        sent.push(method)
        // Stop arrives while the page answers the compile.
        if (method === 'Runtime.compileScript') {
          return Promise.resolve().then(() => {
            stop.abort()
            return {}
          })
        }
        return Promise.resolve({ result: { type: 'number', value: 2 } })
      },
    }
    const tab = fromPartial<HeadlessBrowserTab>({ cdp: Promise.resolve(fromAny(cdp)) })

    await expect(
      evaluateInHeadlessBrowserPage(
        fromPartial<HeadlessBrowserSession>({}),
        tab,
        { expression: '1 + 1' },
        stop.signal,
      ),
    ).rejects.toThrow()

    expect(sent).toEqual(['Runtime.compileScript'])
  })

  it('ends an expression the page is still running when Stop comes', async () => {
    const stop = new AbortController()
    const cdp = {
      send: (method: string) => {
        if (method === 'Runtime.compileScript') return Promise.resolve({ scriptId: '1' })
        // The page never answers the run, as with an endless loop; Stop comes meanwhile.
        stop.abort()
        return new Promise(() => undefined)
      },
    }
    const tab = fromPartial<HeadlessBrowserTab>({ cdp: Promise.resolve(fromAny(cdp)) })
    let settled = false

    const evaluating = evaluateInHeadlessBrowserPage(
      fromPartial<HeadlessBrowserSession>({}),
      tab,
      { expression: 'while (true) {}' },
      stop.signal,
    ).finally(() => {
      settled = true
    })
    evaluating.catch(() => undefined)

    await vi.waitFor(() => expect(settled).toBe(true))
    await expect(evaluating).rejects.toThrow()
  })
})
