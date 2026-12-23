import { act, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { drawMermaid } from '@/shared/lib/mermaid-diagram'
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

// The two diagrams an agent sent that the chat showed only as code (December 2026).
const FLOWCHART = [
  'flowchart TB',
  '  subgraph APP["Container App (1 replica in dev and staging)"]',
  '    direction LR',
  '    WEB["Web server<br/>Back Office"]',
  '    TICK["Sourcing timer<br/>runTick() every 5 min"]',
  '  end',
  '  PG[("Postgres")]',
  '  TICK -- "1. claim due sources" --> PG',
  '  TICK -. "spans, logs" .-> WEB',
  '  WEB --> PG',
].join('\n')
const ER_DIAGRAM = [
  'erDiagram',
  '  source ||--o{ source_watch_entry : "watches"',
  '  source {',
  '    bigint id PK',
  '  }',
].join('\n')
const GANTT = ['gantt', '  title Plan', '  Build :a1, 2026-01-01, 30d'].join('\n')

function fenced(language: string, source: string) {
  return ['Before.', '', `\`\`\`${language}`, source, '```', '', 'After.'].join('\n')
}

/** Renders a settled answer and waits for its one diagram to be drawn. */
async function renderDrawn(source: string) {
  // The block asks for this drawing (the default appearance is dark); the same promise settles it.
  await act(async () => {
    render(<StreamingText text={fenced('mermaid', source)} />)
    await drawMermaid(source, 'dark')
  })
}

function svgOf(image: HTMLElement) {
  const src = image.getAttribute('src') ?? ''
  expect(src.startsWith('data:image/svg+xml')).toBe(true)
  return decodeURIComponent(src.slice(src.indexOf(',') + 1))
}

// The diagram library and its layout engine are a large lazy chunk; load them once up front.
const LIBRARY_LOAD_TIMEOUT_MS = 30_000

describe('StreamingText Mermaid blocks', () => {
  beforeAll(async () => {
    await import('beautiful-mermaid')
  }, LIBRARY_LOAD_TIMEOUT_MS)

  it.each([
    ['flowchart', FLOWCHART, 'Postgres'],
    ['erDiagram', ER_DIAGRAM, 'source_watch_entry'],
  ])('draws a settled %s block as an image', async (kind, source, label) => {
    await renderDrawn(source)

    const image = screen.getByRole('img', { name: `Mermaid ${kind} diagram` })
    const svg = svgOf(image)
    expect(svg).toContain(label)
    // An image loads nothing: the font import and any remote URL are gone.
    expect(svg).not.toMatch(/@import|https?:\/\/fonts/u)
    // The source stays one click away, in a closed disclosure.
    const disclosure = screen.getByText('Diagram source').closest('details')
    expect(disclosure).not.toHaveAttribute('open')
    const sourceView = screen.getByRole('region', { name: 'mermaid source', hidden: true })
    expect(disclosure).toContainElement(sourceView)
    expect(sourceView).toHaveTextContent(kind)
  })

  it('shows the source and the reason for a diagram type it cannot draw', async () => {
    await renderDrawn(GANTT)

    expect(screen.getByText(/Only flowchart, state, sequence/u)).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('region', { name: 'mermaid source' })).toHaveTextContent('Build :a1')
  })

  it('keeps a Mermaid block that is still streaming as text', () => {
    render(<StreamingText text={['```mermaid', FLOWCHART].join('\n')} isStreaming />)

    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('Drawing diagram…')).toBeNull()
    expect(screen.getByText(/flowchart TB/u)).toBeInTheDocument()
  })
})
