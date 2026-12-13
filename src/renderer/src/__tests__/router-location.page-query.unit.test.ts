import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { describe, expect, it } from 'vitest'
import { ROUTER_ORIGIN, sessionSwitchRewrite, withoutPageQuery } from '../router-location'

const PAGE_SEARCH = '?openwaggle-automation-id=qa&window=pop-out'

const url = (href: string) => new URL(href, ROUTER_ORIGIN)

describe('withoutPageQuery', () => {
  // TanStack's hash history appends the page's query to the hash's own path and query.
  it.each([
    ['a path', `/sessions/a${PAGE_SEARCH}`, '/sessions/a'],
    ['a path and its query', `/sessions/a?panel=diff${PAGE_SEARCH}`, '/sessions/a?panel=diff'],
    ['a hash after it', `/sessions/a?branch=b${PAGE_SEARCH}#top`, '/sessions/a?branch=b#top'],
  ])('drops the page’s query after %s', (_name, href, expected) => {
    const result = withoutPageQuery(url(href), PAGE_SEARCH)

    expect(result.href.replace(ROUTER_ORIGIN, '')).toBe(expected)
  })

  it('leaves a location without the page’s query, and a page without one', () => {
    expect(withoutPageQuery(url('/sessions/a?panel=diff'), PAGE_SEARCH).search).toBe('?panel=diff')
    expect(withoutPageQuery(url('/sessions/a?panel=diff'), '').search).toBe('?panel=diff')
  })
})

describe('the router’s input rewrite', () => {
  const root = createRootRoute()
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/sessions/$sessionId' }),
  ])

  // Hidden QA of the Session pop-out: `#/sessions/a?panel=diff` on the pop-out's page read as
  // `panel: 'diff?openwaggle-automation-id=…'` plus `window: 'pop-out'`.
  it('reads a location from the URL as the route alone', async () => {
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [`/sessions/a?panel=diff${PAGE_SEARCH}`] }),
      origin: ROUTER_ORIGIN,
      rewrite: sessionSwitchRewrite(
        () => ({ pathname: '/', search: {} }),
        () => PAGE_SEARCH,
      ),
    })

    await router.load()

    expect(router.state.location.href).toBe('/sessions/a?panel=diff')
    expect(router.state.location.search).toEqual({ panel: 'diff' })
  })
})
