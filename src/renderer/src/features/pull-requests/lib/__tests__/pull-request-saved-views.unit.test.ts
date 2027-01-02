import { describe, expect, it } from 'vitest'
import { chipValue, hasFilters, hostFilters, NO_FILTERS } from '../pull-request-filters'
import {
  openedView,
  sameView,
  savedViewQuery,
  suggestedViewName,
} from '../pull-request-saved-views'

const choice = {
  ...NO_FILTERS,
  project: '/work/jotter',
  checks: 'failing',
  draft: false,
  label: 'bug',
} as const
const label = (path: string) => path.split('/').at(-1) ?? path

describe('the filters as the Host takes them', () => {
  it('passes only the filters that are on', () => {
    expect(hostFilters(NO_FILTERS)).toEqual({})
    expect(hasFilters(NO_FILTERS)).toBe(false)
    expect(hostFilters({ ...choice, host: 'github.com', author: 'octo' })).toEqual({
      projectPaths: ['/work/jotter'],
      hosts: ['github.com'],
      checks: 'failing',
      draft: false,
      labels: ['bug'],
      author: 'octo',
    })
  })

  it('words each chip', () => {
    expect(chipValue('project', choice, label)).toBe('jotter')
    expect(chipValue('checks', choice, label)).toBe('Failing')
    expect(chipValue('draft', choice, label)).toBe('No drafts')
    expect(chipValue('draft', { ...choice, draft: true }, label)).toBe('Drafts only')
    expect(chipValue('author', choice, label)).toBeNull()
  })
})

describe('saved views (story 36)', () => {
  it('keeps the tab and the filters, and opens them again as they were', () => {
    const query = savedViewQuery('mine', { ...choice, host: 'github.com' })

    expect(query).toEqual({
      view: 'mine',
      state: 'open',
      filters: {
        projectPaths: ['/work/jotter'],
        hosts: ['github.com'],
        checks: 'failing',
        draft: false,
        labels: ['bug'],
      },
    })
    expect(openedView(query)).toEqual({ tab: 'mine', choice: { ...choice, host: 'github.com' } })
    // All reads "involved", and opens as All.
    expect(openedView(savedViewQuery('all', NO_FILTERS))).toEqual({
      tab: 'all',
      choice: NO_FILTERS,
    })
  })

  it('opens the first of several values', () => {
    const opened = openedView({
      view: 'review-requested',
      state: 'open',
      filters: { labels: ['bug', 'ui'], projectPaths: ['/a', '/b'] },
    })
    expect(opened.choice).toEqual({ ...NO_FILTERS, label: 'bug', project: '/a' })
  })

  it('matches the view on screen whatever order its filters were written in', () => {
    const saved = savedViewQuery('mine', choice)
    expect(sameView(saved, { ...saved, filters: { ...saved.filters } })).toBe(true)
    expect(sameView(saved, savedViewQuery('mine', { ...choice, label: 'ui' }))).toBe(false)
    expect(sameView(saved, savedViewQuery('all', choice))).toBe(false)
  })

  it('suggests a name from the tab and each filter', () => {
    expect(suggestedViewName('all', NO_FILTERS, label)).toBe('All open')
    expect(suggestedViewName('mine', { ...choice, host: 'github.com' }, label)).toBe(
      'Mine · github.com · jotter · Failing · No drafts · bug',
    )
  })
})
