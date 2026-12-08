import { describe, expect, it } from 'vitest'
import { replyClipboardContent } from '../reply-clipboard'
import { TRANSCRIPT_SELECTION_HOST } from '../transcript-selection-host'

describe('replyClipboardContent', () => {
  it('copies a reply as clean HTML and as the text the transcript shows', () => {
    const copied = replyClipboardContent(
      '**Done.** See [docs](https://example.com).\n\n- one\n- `two`\n\n```ts\nconst a = 1 < 2\n```',
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(copied.html).toBe(
      '<p><strong>Done.</strong> See <a href="https://example.com">docs</a>.</p>' +
        '<ul><li>one</li><li><code>two</code></li></ul>' +
        '<pre><code>const a = 1 &lt; 2</code></pre>',
    )
    expect(copied.text).toBe('Done. See docs.\n\n• one\n• two\n\nconst a = 1 < 2')
  })

  it.each([
    ['a list that starts past 1', '5. five\n6. six', '<ol start="5">', '5. five\n6. six'],
    ['a list that starts at 1', '1. one\n2. two', '<ol>', '1. one\n2. two'],
  ])('keeps the numbers of %s', (_case, markdown, openingTag, text) => {
    const copied = replyClipboardContent(markdown, TRANSCRIPT_SELECTION_HOST)

    expect(copied.html.startsWith(openingTag)).toBe(true)
    expect(copied.text).toBe(text)
  })
})
