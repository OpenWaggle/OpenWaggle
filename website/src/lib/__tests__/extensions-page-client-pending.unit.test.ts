// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { enhanceExtensionsPage } from '../extensions-page-client'
import { EXTENSIONS_LOADING_TEXT, EXTENSIONS_UNAVAILABLE_TEXT } from '../extensions-page-list-state'
import { BUILT, list, query, renderPage, shownIds } from './extensions-page-client-dom'

const NEVER = () => new Promise<Response>(() => undefined)

// Round-3 review: production builds from the empty committed copy said nothing was listed
// until the browser's refresh replaced it.
describe('enhanceExtensionsPage on a page built from the empty committed copy', () => {
  beforeEach(() => {
    renderPage(list([]), { pending: true })
  })

  function visible(selector: string) {
    return !query(selector, HTMLElement).hidden
  }

  it('says it is loading, not that nothing is listed, until the list answers', () => {
    enhanceExtensionsPage(document, { fetch: NEVER })
    expect(visible('[data-extensions-loading]')).toBe(true)
    expect(query('[data-extensions-loading]', HTMLElement).textContent).toBe(
      EXTENSIONS_LOADING_TEXT,
    )
    expect(visible('[data-extensions-empty]')).toBe(false)
  })

  it.each([
    ['lists the published entries', JSON.stringify(BUILT), ['kanban', 'vault', 'issues'], false],
    ['says nothing is listed when the published list is empty', JSON.stringify(list([])), [], true],
  ])('%s once the list answers', async (_case, body, ids, empty) => {
    const page = enhanceExtensionsPage(document, {
      fetch: () => Promise.resolve(new Response(body)),
    })
    await page?.refreshed
    expect(shownIds()).toEqual(ids)
    expect(visible('[data-extensions-loading]')).toBe(false)
    expect(visible('[data-extensions-empty]')).toBe(empty)
  })

  it('says the list could not be loaded when it does not answer', async () => {
    const page = enhanceExtensionsPage(document, {
      fetch: () => Promise.resolve(new Response('', { status: 503 })),
    })
    await page?.refreshed
    expect(query('[data-extensions-loading]', HTMLElement).textContent).toBe(
      EXTENSIONS_UNAVAILABLE_TEXT,
    )
    expect(visible('[data-extensions-loading]')).toBe(true)
    expect(visible('[data-extensions-empty]')).toBe(false)
  })
})
