import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  headlessBrowserCdp,
  type HeadlessBrowserSession,
  type HeadlessBrowserTab,
} from '../headless-browser-tabs'

describe("a headless browser tab's CDP session", () => {
  it('is let go when its Runtime domain cannot start, and opened again by the next caller', async () => {
    let detached = 0
    let opened = 0
    const cdp = {
      send: () => Promise.reject(new Error('Target closed')),
      detach: () => Promise.resolve(void (detached += 1)),
    }
    const session = fromPartial<HeadlessBrowserSession>({
      context: fromAny({
        newCDPSession: () => Promise.resolve(void (opened += 1)).then(() => cdp),
      }),
    })
    const tab = fromPartial<HeadlessBrowserTab>({ page: fromAny({}), cdp: null })

    await expect(headlessBrowserCdp(session, tab)).rejects.toThrow('Target closed')
    // Review 1 of the rev 4 fixes: the failed session stayed attached to the page.
    expect(detached).toBe(1)
    expect(tab.cdp).toBeNull()
    await expect(headlessBrowserCdp(session, tab)).rejects.toThrow('Target closed')
    expect(opened).toBe(2)
  })
})
