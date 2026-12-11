import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownDocument } from '@/shared/ui/MarkdownDocument'
import { StreamingText } from '../StreamingText'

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

const QUOTE = { kind: 'reply', agentName: null, model: null, sentAt: null } as const

const TABLE = ['Before.', '', '| a | b |', '| --- | --- |', '| one | two |', '', 'After.'].join(
  '\n',
)

/** The table, after checking it sits alone in the box that scrolls it. */
function scrolledTable(container: HTMLElement) {
  const table = container.querySelector('table')
  expect(table?.parentElement).toHaveClass('markdown-table-scroll')
  expect(table?.parentElement?.children).toHaveLength(1)
  return table
}

// A wide table scrolled the whole transcript sideways in a 420px pop-out, and in a narrow main
// window: it now scrolls inside its own box.
describe('a Markdown table', () => {
  it.each([
    ['settled', false],
    ['streaming', true],
  ])('in a %s reply scrolls inside its own box', (_case, isStreaming) => {
    const { container } = render(<StreamingText text={TABLE} isStreaming={isStreaming} />)

    const table = scrolledTable(container)
    expect(table).not.toHaveAttribute('node')
    expect(table?.querySelectorAll('td')).toHaveLength(2)
  })

  it('keeps the Markdown lines a Transcript quote cites on the table', () => {
    const { container } = render(<StreamingText text={TABLE} quote={QUOTE} />)

    expect(scrolledTable(container)).toHaveAttribute('data-source-lines', '2-4')
  })

  it('scrolls inside its own box in other Markdown documents too', () => {
    const { container } = render(<MarkdownDocument>{TABLE}</MarkdownDocument>)

    scrolledTable(container)
  })
})
