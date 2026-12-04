import { describe, expect, it } from 'vitest'
import { plainPreview } from '../prompt-rail-preview-text'

describe('plainPreview', () => {
  it.each([
    ['plain text', 'fix the login bug', 'fix the login bug'],
    ['a heading and a list', '## Plan\n\n- first\n- second', 'Plan first second'],
    ['an ordered list and a quote', '1. one\n2) two\n> quoted', 'one two quoted'],
    ['emphasis and inline code', 'make **this** _very_ `fast`', 'make this very fast'],
    ['a link and an image', 'see [the docs](https://x.test/a) ![shot](a.png)', 'see the docs shot'],
    ['a fenced block', 'run\n```ts\nconst a = 1\n```\ndone', 'run const a = 1 done'],
    // Stripping every `_` and `*` broke identifiers and arithmetic in prompts about code.
    ['marks that are not emphasis', 'rename user_id, then 2 * 3', 'rename user_id, then 2 * 3'],
    ['line breaks and runs of spaces', ' a\n\n  b \t c ', 'a b c'],
  ])('reads %s as one line of text', (_name, markdown, text) => {
    expect(plainPreview(markdown)).toBe(text)
  })

  it('reads only the start of a long message, never half of a surrogate pair', () => {
    const preview = plainPreview(`${'a'.repeat(599)}😀${'b'.repeat(5000)}`)

    expect(preview).toBe('a'.repeat(599))
  })
})
