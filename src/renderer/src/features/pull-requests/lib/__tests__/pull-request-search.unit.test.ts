import { describe, expect, it } from 'vitest'
import { normalizedSearch, rowMatchesSearch } from '../pull-request-search'
import { pageRow } from './pull-requests.test-utils'

const ROW = pageRow(655, {
  title: 'Bound CLI calls to one minute',
  author: 'Lin',
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'widgets' },
})

describe('rowMatchesSearch', () => {
  it('keeps every row for an empty or blank search', () => {
    expect(rowMatchesSearch(ROW, '')).toBe(true)
    expect(rowMatchesSearch(ROW, '   ')).toBe(true)
  })

  it.each([
    ['its title', 'one minute'],
    ['its repository', 'acme/widgets'],
    ['its number', '#655'],
    ['its number as a GitLab host writes it', '!655'],
    ['its number alone', '655'],
    ['its author', 'lin'],
  ])('matches %s, whatever the case', (_field, text) => {
    expect(rowMatchesSearch(ROW, text)).toBe(true)
    expect(rowMatchesSearch(ROW, text.toUpperCase())).toBe(true)
  })

  it('drops a row that holds none of the text, and one whose author is unknown for an author', () => {
    expect(rowMatchesSearch(ROW, 'gadgets')).toBe(false)
    expect(rowMatchesSearch(pageRow(1, { author: null, title: 'Fix' }), 'lin')).toBe(false)
  })

  it('compares the text trimmed', () => {
    expect(normalizedSearch('  Lin ')).toBe('lin')
    expect(rowMatchesSearch(ROW, '  lin  ')).toBe(true)
  })
})
