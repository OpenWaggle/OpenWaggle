import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { storeProjectDraftNavigation } from '../open-project-in-draft'

const initial = useSidebarViewStore.getInitialState()
afterEach(() => useSidebarViewStore.setState(initial, true))

describe('opening a project in a draft from outside the sidebar', () => {
  it('shows the project: expands it and unfolds Projects (decision 24)', () => {
    useSidebarViewStore.setState({ projectsFolded: true, projectExpandedByPath: {} })

    storeProjectDraftNavigation(vi.fn()).expandProject('/work/app')

    expect(useSidebarViewStore.getState().projectsFolded).toBe(false)
    expect(useSidebarViewStore.getState().projectExpandedByPath['/work/app']).toBe(true)
  })
})
