import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatDisplayPathProvider } from '../../components/ChatDisplayPathContext'
import { StreamingText } from '../../components/StreamingText'
import { rangeClipboardContent } from '../transcript-clipboard'

vi.mock('@/shared/lib/syntax/syntax-service', () => ({
  syntaxService: {
    highlight: vi.fn(async (input: { source: string; language: string; theme: string }) => ({
      status: 'plain-text' as const,
      language: input.language,
      theme: input.theme,
      lines: input.source.split('\n').map((line) => [{ content: line }]),
      elapsedMs: 0,
    })),
  },
}))

const REPLY = [
  'Run **this check** first.',
  '',
  '```ts',
  'function a() {',
  '    return 1',
  '}',
  '```',
  '',
  '3. alpha',
  '4. beta',
  '5. gamma',
].join('\n')

function textNodeWith(container: HTMLElement, text: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.includes(text)) return node
  }
  throw new Error(`No text node holds ${text}`)
}

function rangeOver(container: HTMLElement, from: string, to: string = from) {
  const start = textNodeWith(container, from)
  const end = textNodeWith(container, to)
  const range = document.createRange()
  range.setStart(start, start.textContent?.indexOf(from) ?? 0)
  range.setEnd(end, (end.textContent?.indexOf(to) ?? 0) + to.length)
  return range
}

function renderReply() {
  return render(
    <ChatDisplayPathProvider projectPath="/work/repo" worktreePath={null} workingPath="/work/repo">
      <StreamingText text={REPLY} />
    </ChatDisplayPathProvider>,
  ).container
}

describe('rangeClipboardContent', () => {
  it('keeps the lines and indentation of a selection inside one code block', () => {
    const container = renderReply()

    const copied = rangeClipboardContent(rangeOver(container, 'function a', '}'))

    expect(copied.text).toBe('function a() {\n    return 1\n}')
    expect(copied.html).toBe('<pre><code>function a() {\n    return 1\n}</code></pre>')
  })

  it('keeps the list and its numbers for a selection across some of its items', () => {
    const container = renderReply()

    const copied = rangeClipboardContent(rangeOver(container, 'beta', 'gamma'))

    expect(copied.text).toBe('4. beta\n5. gamma')
    expect(copied.html).toBe('<ol start="4"><li>beta</li><li>gamma</li></ol>')
  })

  it('keeps the numbers of a list the selection starts inside of', () => {
    const container = renderReply()

    const copied = rangeClipboardContent(rangeOver(container, 'this', 'beta'))

    expect(copied.text).toMatch(/\n3\. alpha\n4\. beta$/u)
    expect(copied.html).toMatch(/<ol start="3"><li>alpha<\/li><li>beta<\/li><\/ol>$/u)
  })

  it.each([
    ['alpha', '<ol start="3">', '3. alpha'],
    ['beta', '<ol start="4">', '4. beta'],
  ])('numbers a list cut at %s from its first selected item', (first, openingTag, line) => {
    const container = render(
      <ChatDisplayPathProvider
        projectPath="/work/repo"
        worktreePath={null}
        workingPath="/work/repo"
      >
        <StreamingText text={'3. alpha\n4. beta\n\nAfter para'} />
      </ChatDisplayPathProvider>,
    ).container

    const copied = rangeClipboardContent(rangeOver(container, first, 'After'))

    expect(copied.html.startsWith(openingTag)).toBe(true)
    expect(copied.text.startsWith(line)).toBe(true)
  })

  it('keeps the formatting around a selection inside it', () => {
    const container = renderReply()

    const copied = rangeClipboardContent(rangeOver(container, 'this'))

    expect(copied).toEqual({ text: 'this', html: '<strong>this</strong>' })
  })

  it('copies words inside one list item without its marker', () => {
    const container = renderReply()

    expect(rangeClipboardContent(rangeOver(container, 'alph')).text).toBe('alph')
  })

  it("leaves out a message's time between a prompt and its reply", () => {
    const { container } = render(
      <div>
        <p>Add a loading state.</p>
        <time dateTime="2025-06-03T09:12:40.000Z" data-copy-skip="">
          5m ago
        </time>
        <p>Done.</p>
      </div>,
    )

    const copied = rangeClipboardContent(rangeOver(container, 'Add', 'Done.'))

    expect(copied.text).not.toContain('5m ago')
    expect(copied.text).toContain('Done.')
  })
})
