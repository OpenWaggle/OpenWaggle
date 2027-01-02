import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { savedViewQuery } from '../../lib/pull-request-saved-views'
import {
  MAX_CHANGE_REQUEST_SAVED_VIEWS,
  useChangeRequestSavedViewsStore,
} from '../../state/change-request-saved-views-store'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { PullRequestSaveView } from '../PullRequestSaveView'
import { PullRequestRemovedView, PullRequestSavedViews } from '../PullRequestSavedViews'

vi.mock('../../hooks/useProjects', () => ({
  useProjects: () => ({ paths: ['/work/jotter'], label: (path: string) => path.split('/').at(-1) }),
}))

/** Each saved view's name, with " *" after the one chosen. */
const names = () =>
  [
    ...screen
      .getByRole('group', { name: 'Saved views' })
      .querySelectorAll<HTMLElement>('button[aria-pressed]'),
  ].map((button) => {
    const chosen = button.getAttribute('aria-pressed') === 'true' ? ' *' : ''
    return `${button.textContent ?? ''}${chosen}`
  })

function renderViews() {
  return render(
    <>
      <PullRequestSaveView />
      <PullRequestSavedViews />
      <PullRequestRemovedView />
    </>,
  )
}

beforeEach(() => {
  localStorage.clear()
  useChangeRequestSavedViewsStore.setState({ views: [] })
  usePullRequestsViewStore.setState({ tab: 'all', filters: NO_FILTERS, removedView: null })
})

describe('saving a view (story 36)', () => {
  it('shows nothing until a view is saved', () => {
    renderViews()
    expect(screen.queryByRole('group', { name: 'Saved views' })).toBeNull()
  })

  it('offers a name from the tab and filters, and saves the view on screen', () => {
    usePullRequestsViewStore.setState({
      tab: 'mine',
      filters: { ...NO_FILTERS, project: '/work/jotter', checks: 'failing' },
    })
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Save view' }))
    const field = screen.getByRole('textbox', { name: 'Name of the saved view' })
    expect(field).toHaveValue('Mine · jotter · Failing')
    fireEvent.change(field, { target: { value: '  Release week ' } })
    fireEvent.submit(field)

    expect(useChangeRequestSavedViewsStore.getState().views).toEqual([
      expect.objectContaining({
        name: 'Release week',
        query: savedViewQuery('mine', {
          ...NO_FILTERS,
          project: '/work/jotter',
          checks: 'failing',
        }),
      }),
    ])
    // The view on screen is the one just saved.
    expect(names()).toEqual(['Release week *'])
    expect(screen.queryByRole('textbox', { name: 'Name of the saved view' })).toBeNull()
  })

  it('says plainly when the page keeps no more views', () => {
    useChangeRequestSavedViewsStore.setState({
      views: Array.from({ length: MAX_CHANGE_REQUEST_SAVED_VIEWS }, (_, index) => ({
        id: String(index),
        name: `View ${String(index)}`,
        query: savedViewQuery('all', NO_FILTERS),
      })),
    })
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Save view' }))

    expect(screen.queryByRole('textbox', { name: 'Name of the saved view' })).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(
      'You have 30 saved views, the most the page keeps. Remove one to save this view.',
    )
  })
})

describe('using saved views (story 36)', () => {
  beforeEach(() => {
    useChangeRequestSavedViewsStore.setState({
      views: [
        {
          id: 'a',
          name: 'Mine failing',
          query: savedViewQuery('mine', { ...NO_FILTERS, checks: 'failing' }),
        },
        { id: 'b', name: 'Review', query: savedViewQuery('review-requested', NO_FILTERS) },
        { id: 'c', name: 'Drafts', query: savedViewQuery('all', { ...NO_FILTERS, draft: true }) },
      ],
    })
  })

  it('opens a view’s tab and filters, and marks it chosen', () => {
    renderViews()
    expect(names()).toEqual(['Mine failing', 'Review', 'Drafts'])

    fireEvent.click(screen.getByRole('button', { name: 'Mine failing' }))

    expect(usePullRequestsViewStore.getState()).toMatchObject({
      tab: 'mine',
      filters: { ...NO_FILTERS, checks: 'failing' },
    })
    expect(names()).toEqual(['Mine failing *', 'Review', 'Drafts'])
  })

  it('renames a view from its menu', () => {
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Review options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const field = screen.getByRole('textbox', { name: 'New name for Review' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'Waiting on me' } })
    fireEvent.submit(field)

    expect(names()).toEqual(['Mine failing', 'Waiting on me', 'Drafts'])
    expect(screen.getByRole('button', { name: 'Waiting on me' })).toHaveFocus()
  })

  it('leaves the name when Escape ends the rename', () => {
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Review options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const field = screen.getByRole('textbox', { name: 'New name for Review' })
    fireEvent.change(field, { target: { value: 'Something else' } })
    fireEvent.keyDown(field, { key: 'Escape' })

    expect(names()).toEqual(['Mine failing', 'Review', 'Drafts'])
    expect(screen.getByRole('button', { name: 'Review' })).toHaveFocus()
  })

  it('removes a view without asking, and Undo puts it back in its place', () => {
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Review options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))

    expect(names()).toEqual(['Mine failing', 'Drafts'])
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Removed “Review”.')

    fireEvent.click(within(status).getByRole('button', { name: 'Undo' }))

    expect(names()).toEqual(['Mine failing', 'Review', 'Drafts'])
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('dismisses the removal line, and the view stays removed', () => {
    renderViews()

    fireEvent.click(screen.getByRole('button', { name: 'Drafts options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.queryByRole('status')).toBeNull()
    expect(names()).toEqual(['Mine failing', 'Review'])
  })

  it('keeps the views on this computer', () => {
    act(() => {
      useChangeRequestSavedViewsStore.getState().rename('a', 'Renamed')
    })
    const stored = localStorage.getItem('openwaggle:change-request-saved-views:v1') ?? ''
    expect(stored).toContain('"name":"Renamed"')
    expect(stored).not.toContain('"name":"Mine failing"')
  })
})
