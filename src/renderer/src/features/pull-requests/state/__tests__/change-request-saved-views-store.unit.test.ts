/**
 * The views are kept in the window's localStorage, so this suite needs a DOM.
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'openwaggle:change-request-saved-views:v1'
const QUERY = { view: 'mine', state: 'open', filters: { draft: false } } as const

async function loadStore() {
  vi.resetModules()
  const module = await import('../change-request-saved-views-store')
  return module
}

describe('Saved views of the Pull requests page', () => {
  beforeEach(() => window.localStorage.clear())

  it('keeps a named view across a reload, never its page or limit', async () => {
    const { useChangeRequestSavedViewsStore: store } = await loadStore()

    const view = store.getState().save('  My drafts  ', QUERY)
    const reloaded = (await loadStore()).useChangeRequestSavedViewsStore

    expect(view).toMatchObject({ name: 'My drafts', query: QUERY })
    expect(reloaded.getState().views).toEqual([view])
  })

  it('renames and removes a view, and refuses a view with no name', async () => {
    const { useChangeRequestSavedViewsStore: store } = await loadStore()
    const view = store.getState().save('Mine', QUERY)

    store.getState().rename(view?.id ?? '', 'Everything of mine')
    expect(store.getState().views[0]?.name).toBe('Everything of mine')
    expect(store.getState().save('   ', QUERY)).toBeNull()
    store.getState().remove(view?.id ?? '')
    expect(store.getState().views).toEqual([])
  })

  it('puts a removed view back where it was, once, and never past the limit', async () => {
    const { useChangeRequestSavedViewsStore: store } = await loadStore()
    const first = store.getState().save('First', QUERY)
    const middle = store.getState().save('Middle', QUERY)
    store.getState().save('Last', QUERY)
    if (first === null || middle === null) throw new Error('the views were not saved')

    store.getState().remove(middle.id)
    store.getState().restore(middle, 1)
    store.getState().restore(middle, 0)

    expect(store.getState().views.map((view) => view.name)).toEqual(['First', 'Middle', 'Last'])
  })

  it('refuses a view past the most a person keeps', async () => {
    const { useChangeRequestSavedViewsStore: store, MAX_CHANGE_REQUEST_SAVED_VIEWS } =
      await loadStore()

    for (let index = 0; index < MAX_CHANGE_REQUEST_SAVED_VIEWS; index++) {
      store.getState().save(`View ${String(index)}`, QUERY)
    }

    expect(store.getState().save('One more', QUERY)).toBeNull()
    expect(store.getState().views).toHaveLength(MAX_CHANGE_REQUEST_SAVED_VIEWS)
  })

  it('drops a stored view that no longer decodes and keeps the rest', async () => {
    const kept = {
      id: 'a',
      name: 'Mine',
      query: { ...QUERY, page: { host: 'github.com', cursor: 'c2' }, limit: 20 },
    }
    const stale = { id: 'b', name: 'Old', query: { view: 'starred', state: 'open', filters: {} } }
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state: { views: [kept, stale] }, version: 1 }),
    )

    const { useChangeRequestSavedViewsStore: store } = await loadStore()

    expect(store.getState().views).toEqual([{ id: 'a', name: 'Mine', query: QUERY }])
  })

  it('starts with no views when the stored text is not JSON, and saves over it', async () => {
    window.localStorage.setItem(STORAGE_KEY, '{"state": {"views": [')

    const { useChangeRequestSavedViewsStore: store } = await loadStore()

    expect(store.getState().views).toEqual([])
    const view = store.getState().save('Mine', QUERY)
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '')).toMatchObject({
      state: { views: [view] },
    })
  })

  it('takes the views another window saved, so its next write keeps them', async () => {
    const { useChangeRequestSavedViewsStore: store } = await loadStore()
    const here = store.getState().save('Here', QUERY)
    const there = { id: 'there', name: 'There', query: QUERY }
    // The other window wrote both views; this window hears it as a storage event.
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state: { views: [here, there] }, version: 1 }),
    )

    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY }))
    await vi.waitFor(() => expect(store.getState().views).toEqual([here, there]))
    store.getState().save('Later', QUERY)

    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '')
    expect(stored).toMatchObject({ state: { views: [here, there, { name: 'Later' }] } })
  })
})
