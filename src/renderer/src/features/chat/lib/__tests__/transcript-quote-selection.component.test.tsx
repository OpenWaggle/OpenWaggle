import { SessionId } from '@shared/types/brand'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ChatDisplayPathProvider } from '../../components/ChatDisplayPathContext'
import { StreamingText } from '../../components/StreamingText'
import { transcriptQuoteExcerpts } from '../transcript-quote-selection'
import { TRANSCRIPT_SELECTION_HOST } from '../transcript-selection-host'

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

vi.mock('../../components/InlineVisualization', () => ({
  InlineVisualization: () => <div>chart</div>,
}))

const REPLY_QUOTE = { kind: 'reply', agentName: null, model: null, sentAt: null } as const

const REPLY = [
  'Done — the gate now accepts the increase.',
  '',
  '**What I did**',
  '',
  '- Verified the label with `bun scripts/perf-gate/gate.ts labels`.',
  '- Re-ran the failed job on the existing run (attempt 2). The label alone does not start a run.',
  '',
  '```ts',
  'const first = 1',
  'const second = 2',
  '```',
].join('\n')

/** The text node holding `text`, so a test can put a selection inside it. */
function textNodeWith(container: HTMLElement, text: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.includes(text)) return node
  }
  throw new Error(`No text node holds ${text}`)
}

/** A range from the start of `from` to the end of `to`, as a mouse selection would make. */
function rangeOver(container: HTMLElement, from: string, to: string = from) {
  const start = textNodeWith(container, from)
  const end = textNodeWith(container, to)
  const range = document.createRange()
  range.setStart(start, start.textContent?.indexOf(from) ?? 0)
  const endOffset = (end.textContent?.indexOf(to) ?? 0) + to.length
  range.setEnd(end, endOffset)
  return range
}

function renderReply(children: ReactNode) {
  return render(
    <ChatDisplayPathProvider projectPath="/work/repo" worktreePath={null} workingPath="/work/repo">
      {children}
    </ChatDisplayPathProvider>,
  ).container
}

describe('transcriptQuoteExcerpts', () => {
  it('quotes the whole source of the smallest block that holds the highlight', () => {
    const container = renderReply(<StreamingText text={REPLY} quote={REPLY_QUOTE} />)

    const [excerpt, ...rest] = transcriptQuoteExcerpts(
      rangeOver(container, 'failed job'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(rest).toEqual([])
    expect(excerpt).toMatchObject({
      kind: 'reply',
      source:
        '- Re-ran the failed job on the existing run (attempt 2). The label alone does not start a run.',
      highlighted: 'failed job',
      highlightedLines: { first: 0, last: 0 },
      incomplete: false,
    })
  })

  it('quotes every block from the first to the last one the highlight touches', () => {
    const container = renderReply(<StreamingText text={REPLY} quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'the increase', 'What I did'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt?.source).toBe('Done — the gate now accepts the increase.\n\n**What I did**')
    expect(excerpt?.highlightedLines).toEqual({ first: 0, last: 2 })
  })

  it('quotes a whole fenced code block and points at the highlighted line', () => {
    const container = renderReply(<StreamingText text={REPLY} quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'second = 2'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt?.source).toBe('```ts\nconst first = 1\nconst second = 2\n```')
    expect(excerpt?.highlightedLines).toEqual({ first: 2, last: 2 })
  })

  it('keeps the line breaks of a highlight across lines of one code block', () => {
    const container = renderReply(<StreamingText text={REPLY} quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'first = 1', 'second = 2'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt?.highlighted).toBe('first = 1\nconst second = 2')
    expect(excerpt?.highlightedLines).toEqual({ first: 1, last: 2 })
  })

  it('quotes what the agent wrote, not the shortened paths the transcript shows', () => {
    const container = renderReply(
      <StreamingText text={'Edited /work/repo/src/app.ts today.'} quote={REPLY_QUOTE} />,
    )

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'today'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(container.textContent).not.toContain('/work/repo')
    expect(excerpt?.source).toBe('Edited /work/repo/src/app.ts today.')
  })

  it('maps blocks after an inline visualization to their own lines', () => {
    const text = [
      'Before the chart.',
      '',
      'visualize{"path":"/tmp/chart.html"}',
      '',
      'After the chart.',
    ].join('\n')
    const container = renderReply(
      <StreamingText
        text={text}
        quote={REPLY_QUOTE}
        visualizationSessionId={SessionId('session-1')}
      />,
    )

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'After the chart'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(container.textContent).toContain('chart')

    expect(excerpt?.source).toBe('After the chart.')
  })

  it.each([
    ['a finished block', 'First paragraph', 'First paragraph is done, see [docs].', false],
    ['the block still being written', 'Second para', 'Second paragraph is still', true],
  ])('quotes %s of a streaming reply', (_case, highlight, source, incomplete) => {
    const text = [
      '[docs]: https://example.com',
      '',
      'First paragraph is done, see [docs].',
      '',
      'Second paragraph is still',
    ].join('\n')
    const container = renderReply(<StreamingText text={text} isStreaming quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, highlight),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt?.source.startsWith(source)).toBe(true)
    expect(excerpt?.incomplete).toBe(incomplete)
  })

  it.each([
    ['right after the block before it', 'Here:\n\n'],
    // The completed blocks end before these blank lines, the fence after them.
    ['after extra blank lines', 'Here:\n\n\n\n'],
  ])('quotes an open code fence while it streams, %s', (_case, before) => {
    const text = `${before}\`\`\`sh\nbun run test\nbun run`
    const container = renderReply(<StreamingText text={text} isStreaming quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'bun run test'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt).toMatchObject({
      source: '```sh\nbun run test\nbun run',
      highlightedLines: { first: 1, last: 1 },
      incomplete: true,
    })
  })

  it.each([
    ['a blockquote', '> Quote:\n>\n', '> ```ts\n> const a = 1\n> const b = 2\n> ```'],
    ['a list item that opens with it', '', '- ```ts\n  const a = 1\n  const b = 2\n  ```'],
  ])('points at the highlighted line of a code block in %s', (_case, before, block) => {
    const container = renderReply(<StreamingText text={before + block} quote={REPLY_QUOTE} />)

    const [excerpt] = transcriptQuoteExcerpts(
      rangeOver(container, 'const b = 2'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(excerpt?.source).toBe(block)
    expect(excerpt?.highlightedLines).toEqual({ first: 2, last: 2 })
  })

  it('leaves out tool rows and keeps reasoning and reply apart', () => {
    const container = renderReply(
      <>
        <StreamingText
          text="Thinking about the gate."
          quote={{ ...REPLY_QUOTE, kind: 'reasoning' }}
        />
        <div>bash: bun run test</div>
        <StreamingText text="All tests pass." quote={REPLY_QUOTE} />
      </>,
    )

    const excerpts = transcriptQuoteExcerpts(
      rangeOver(container, 'about the gate', 'All tests'),
      TRANSCRIPT_SELECTION_HOST,
    )

    expect(
      excerpts.map(({ kind, source, highlighted }) => ({ kind, source, highlighted })),
    ).toEqual([
      { kind: 'reasoning', source: 'Thinking about the gate.', highlighted: 'about the gate.' },
      { kind: 'reply', source: 'All tests pass.', highlighted: 'All tests' },
    ])
  })

  it('quotes nothing outside the agent replies', () => {
    const container = renderReply(
      <>
        <p>A user message</p>
        <StreamingText text="An answer." />
      </>,
    )

    expect(
      transcriptQuoteExcerpts(
        rangeOver(container, 'user message', 'answer'),
        TRANSCRIPT_SELECTION_HOST,
      ),
    ).toEqual([])
  })
})
