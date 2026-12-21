import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { headlessBrowser, scope } from './headless-browser-test-harness'

/*
 * Review round 2 of #663: the first uses of a tab, or of a Session, checked for its CDP session or
 * browser context, waited for a new one, then stored it, so two calls at once each made one.
 */
describe('the Host headless browser, asked twice at once', () => {
  it("opens one CDP session for a tab's first two actions", async () => {
    const { service, browsers } = headlessBrowser()
    await Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' }))

    await Promise.all([
      Effect.runPromise(service.evaluate(scope, { expression: '1' })),
      Effect.runPromise(service.evaluate(scope, { expression: '2' })),
    ])

    expect(browsers[0]?.contexts[0]?.cdpSessions).toBe(1)
  })

  it("keeps one browser context for a Session's first two actions, and closes the other", async () => {
    const { service, browsers } = headlessBrowser()

    const [first, second] = await Promise.all([
      Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:1/' })),
      Effect.runPromise(service.open(scope, { url: 'http://127.0.0.1:2/' })),
    ])

    const contexts = browsers[0]?.contexts ?? []
    expect(contexts.filter((context) => !context.closed)).toHaveLength(1)
    const kept = contexts.find((context) => !context.closed)
    expect(kept?.pages).toHaveLength(2)
    const status = await Effect.runPromise(service.status(scope, { tabId: first.tabId ?? '' }))
    expect(status.available).toBe(true)
    expect(second.tabId).not.toBe(first.tabId)
  })
})
