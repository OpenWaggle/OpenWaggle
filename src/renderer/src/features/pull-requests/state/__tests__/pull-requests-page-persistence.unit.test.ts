/**
 * What the page keeps is in the window's localStorage, so this suite needs a DOM.
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const VIEW_KEY = 'openwaggle:pull-requests-view:v1'
const PAGE_KEY = 'openwaggle:pull-requests-issues-page:v1'
const REQUEST = 'https://github.com/acme/widgets/pull/7'
const ISSUE = 'https://github.com/acme/widgets/issues/42'

/** A relaunch: the module graph starts again and reads what the window stored. */
async function relaunch() {
  vi.resetModules()
  const [view, page] = await Promise.all([
    import('../pull-requests-view-store'),
    import('../page-kind-store'),
  ])
  return { view: view.usePullRequestsViewStore, page: page.usePageKindStore }
}

describe('what Pull requests & Issues keeps across a restart', () => {
  beforeEach(() => window.localStorage.clear())

  it('opens on the tab used last, with the item each tab had open', async () => {
    const { page } = await relaunch()
    page.getState().remember('pull-requests', REQUEST)
    page.getState().remember('issues', ISSUE)

    const restarted = (await relaunch()).page.getState()

    expect(restarted.kind).toBe('issues')
    expect(restarted.selected).toEqual({ 'pull-requests': REQUEST, issues: ISSUE })
  })

  it('starts on Pull requests, with nothing open, when it kept nothing', async () => {
    const { page } = await relaunch()

    expect(page.getState().kind).toBe('pull-requests')
    expect(page.getState().selected).toEqual({ 'pull-requests': null, issues: null })
  })

  it('starts again from its defaults when what it kept no longer decodes', async () => {
    window.localStorage.setItem(
      PAGE_KEY,
      JSON.stringify({ state: { kind: 'epics', selected: { issues: 4 } }, version: 1 }),
    )

    const { page } = await relaunch()

    expect(page.getState().kind).toBe('pull-requests')
    expect(page.getState().selected).toEqual({ 'pull-requests': null, issues: null })
  })

  it('keeps the Pull requests tab’s list tab and filters, and not its removed saved view', async () => {
    const { view } = await relaunch()
    view.getState().openView('mine', {
      project: null,
      host: 'github.com',
      checks: 'failing',
      draft: false,
      label: 'release',
      author: null,
    })

    const restarted = (await relaunch()).view.getState()

    expect(restarted.tab).toBe('mine')
    expect(restarted.filters).toMatchObject({ host: 'github.com', checks: 'failing', draft: false })
    expect(restarted.removedView).toBeNull()
  })

  it('drops a stored filter that no longer decodes', async () => {
    window.localStorage.setItem(
      VIEW_KEY,
      JSON.stringify({ state: { tab: 'mine', filters: { checks: 'flaky' } }, version: 1 }),
    )

    const { view } = await relaunch()

    expect(view.getState().tab).toBe('review-requested')
  })
})
