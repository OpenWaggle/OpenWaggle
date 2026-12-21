import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  clickHeadlessBrowserPage,
  typeIntoHeadlessBrowserPage,
} from '../headless-browser-page-actions'
import type { HeadlessBrowserTab } from '../headless-browser-tabs'

const TIMEOUT_MS = 1_000
/** How long the first wait of each action takes here. */
const FIRST_WAIT_MS = 100

function after<A>(value: A) {
  return new Promise<A>((resolve) => {
    setTimeout(() => resolve(value), FIRST_WAIT_MS)
  })
}

/*
 * Review 1 of the rev 4 fixes: an action's second wait got the whole timeout again, so a click or
 * a typing action could wait twice its timeout.
 */
describe("a Host headless browser action's one timeout", () => {
  it('leaves a click only what its trial click did not use', async () => {
    const timeouts: number[] = []
    const locator = {
      click: (options: { readonly timeout: number }) => {
        timeouts.push(options.timeout)
        return after(undefined)
      },
      boundingBox: (options: { readonly timeout: number }) => {
        timeouts.push(options.timeout)
        return Promise.resolve({ x: 0, y: 0, width: 10, height: 10 })
      },
    }
    const mouse = { click: () => Promise.resolve() }
    const tab = fromPartial<HeadlessBrowserTab>({
      page: fromAny({ locator: () => locator, mouse }),
    })

    await clickHeadlessBrowserPage(
      tab,
      { selector: '#go', timeoutMs: TIMEOUT_MS },
      new AbortController().signal,
    )

    expect(timeouts[0]).toBe(TIMEOUT_MS)
    expect(timeouts[1]).toBeLessThanOrEqual(TIMEOUT_MS - FIRST_WAIT_MS + 20)
  })

  it('leaves typing only what waiting for its field did not use', async () => {
    const timeouts: number[] = []
    const element = {
      isEditable: () => Promise.resolve(true),
      focus: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
    }
    const locator = {
      first: () => ({
        waitFor: (options: { readonly timeout: number }) => {
          timeouts.push(options.timeout)
          return after(undefined)
        },
      }),
      elementHandle: (options: { readonly timeout: number }) => {
        timeouts.push(options.timeout)
        return Promise.resolve(element)
      },
    }
    const keyboard = { press: () => Promise.resolve(), insertText: () => Promise.resolve() }
    const tab = fromPartial<HeadlessBrowserTab>({
      page: fromAny({ locator: () => locator, keyboard }),
    })

    await typeIntoHeadlessBrowserPage(
      tab,
      { selector: '#field', text: 'x', timeoutMs: TIMEOUT_MS },
      new AbortController().signal,
    )

    expect(timeouts[0]).toBe(TIMEOUT_MS)
    expect(timeouts[1]).toBeLessThanOrEqual(TIMEOUT_MS - FIRST_WAIT_MS + 20)
  })
})
