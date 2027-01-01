/**
 * What the Issues tab keeps is in the window's localStorage, so this suite needs a DOM.
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'openwaggle:issues-view:v1'

/** A relaunch: the module graph starts again and reads what the window stored. */
async function relaunch() {
  vi.resetModules()
  return (await import('../issues-view-store')).useIssuesViewStore
}

describe('what the Issues tab keeps across a restart', () => {
  beforeEach(() => window.localStorage.clear())

  it('keeps its list tab, state and filters', async () => {
    const store = await relaunch()
    store.getState().openSavedView('authored', 'closed', {
      repository: 'acme/widgets',
      host: 'github.com',
      label: 'bug',
      author: null,
      assignee: null,
      search: 'timeout',
    })

    const restarted = (await relaunch()).getState()

    expect(restarted.view).toBe('authored')
    expect(restarted.state).toBe('closed')
    expect(restarted.filters).toMatchObject({ repository: 'acme/widgets', search: 'timeout' })
  })

  it('starts from Assigned and Open when what it kept no longer decodes', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state: { view: 'mentioned', state: 'open', filters: {} }, version: 1 }),
    )

    const store = await relaunch()

    expect(store.getState().view).toBe('assigned')
    expect(store.getState().state).toBe('open')
  })
})
