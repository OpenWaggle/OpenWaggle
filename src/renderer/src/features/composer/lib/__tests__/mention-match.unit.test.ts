import { describe, expect, it } from 'vitest'
import { findChangeRequestMatch, findMentionMatch } from '../mention-match'

/** The `#` match with the caret at the end of `text`, which is all the editor holds. */
function hashAtEnd(text: string) {
  return findChangeRequestMatch(text, text.length, () => text)
}

describe('findChangeRequestMatch', () => {
  it.each([
    ['#', '', 0],
    ['see #', '', 4],
    ['see #12', '12', 4],
    ['see #login', 'login', 4],
    ['(#12', '12', 1],
    ['first line\n#fix-auth', 'fix-auth', 11],
  ])('opens the list for %j with the query %j', (text, query, startOffset) => {
    expect(hashAtEnd(text)).toEqual({ trigger: '#', query, startOffset })
  })

  it.each([
    ['inside a word', 'issue#3'],
    ['in a URL', 'https://example.com/page#top'],
    ['after `@`', '@#symbol'],
    ['for a Markdown heading', '# Heading'],
    ['for a second-level heading', '## Heading'],
    ['after the query ended', 'see #12 '],
    ['inside inline code', 'run `git log #'],
  ])('stays shut %s', (_case, text) => {
    expect(hashAtEnd(text)).toBeNull()
  })

  it('stays shut inside a fenced code block written on earlier lines', () => {
    const before = '```sh\necho one\n'
    const line = 'grep #'

    expect(findChangeRequestMatch(line, line.length, () => before + line)).toBeNull()
  })

  it('opens again once the fence is closed', () => {
    const before = '```\ncode\n```\n'
    const line = 'see #4'

    expect(findChangeRequestMatch(line, line.length, () => before + line)?.query).toBe('4')
  })

  it('reads the text before the caret only when the caret could hold a match', () => {
    let reads = 0
    findChangeRequestMatch('plain words', 'plain words'.length, () => {
      reads += 1
      return ''
    })

    expect(reads).toBe(0)
  })
})

describe('findMentionMatch', () => {
  it('keeps matching `@` file mentions as before', () => {
    expect(findMentionMatch('open @src/ap', 'open @src/ap'.length)).toEqual({
      trigger: '@',
      query: 'src/ap',
      startOffset: 5,
    })
    expect(findMentionMatch('mail@example', 'mail@example'.length)).toBeNull()
  })
})
