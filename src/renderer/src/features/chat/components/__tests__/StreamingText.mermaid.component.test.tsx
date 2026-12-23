import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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

/** A flowchart of `nodes` labelled nodes in a chain, about 50 characters a node. */
function longFlowchart(nodes: number) {
  const lines = ['flowchart TD']
  for (let node = 1; node < nodes; node += 1) {
    lines.push(`  N${node}["Step ${node} of the long pipeline"] --> N${node + 1}`)
  }
  return lines.join('\n')
}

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

// The drawing code, the library and its layout engine are a large lazy chunk; load it once.
const LIBRARY_LOAD_TIMEOUT_MS = 30_000

describe('StreamingText Mermaid blocks', () => {
  beforeAll(async () => {
    await import('@/shared/ui/MermaidDiagram')
  }, LIBRARY_LOAD_TIMEOUT_MS)

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.style.removeProperty('--color-text-primary')
  })

  it.each([
    ['flowchart', FLOWCHART, 'Postgres'],
    ['erDiagram', ER_DIAGRAM, 'source_watch_entry'],
    // Mermaid's own header forms beautiful-mermaid refuses: frontmatter, `;`, no direction.
    ['flowchart', '---\ntitle: Plan\n---\nflowchart LR;\n  A["Plan start"] --> B', 'Plan start'],
    ['graph', 'graph; A["Inline start"]-->B', 'Inline start'],
    ['graph', 'graph v\n  A["Arrow start"] --> B', 'Arrow start'],
    ['graph', 'graph V\n  A["Upper arrow"] --> B', 'Upper arrow'],
    ['flowchart', '---\r\n---\r\nflowchart td\r\n  A["Lower start"] --> B', 'Lower start'],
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

  it('keeps the drawn diagram on a theme switch until the new one is drawn', async () => {
    const root = document.documentElement
    root.style.setProperty('--color-text-primary', 'dark-appearance-ink')
    await renderDrawn(FLOWCHART)
    const dark = screen.getByRole('img').getAttribute('src')

    root.style.setProperty('--color-text-primary', 'light-appearance-ink')
    act(() => root.setAttribute('data-theme', 'light'))
    expect(screen.getByRole('img')).toHaveAttribute('src', dark)

    await act(async () => {
      await drawMermaid(FLOWCHART, 'light')
    })
    const light = svgOf(screen.getByRole('img'))
    expect(light).toContain('--fg:light-appearance-ink')
  })

  it('shows the source and the reason for a diagram type it cannot draw', async () => {
    await renderDrawn(GANTT)

    expect(screen.getByText(/Only flowchart, state, sequence/u)).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('region', { name: 'mermaid source' })).toHaveTextContent('Build :a1')
  })

  // ELK lays out on the renderer thread: 25,000 characters froze the window for seconds.
  it('waits for a press before drawing a long diagram', async () => {
    const source = longFlowchart(140)
    render(<StreamingText text={fenced('mermaid', source)} />)

    expect(screen.getByText(/This diagram is large/u)).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()

    const draw = screen.getByRole('button', { name: 'Draw diagram' })
    await act(async () => {
      fireEvent.click(draw)
      await drawMermaid(source, 'dark')
    })

    expect(screen.getByRole('img', { name: 'Mermaid flowchart diagram' })).toBeInTheDocument()
  })

  it('never draws a diagram past the length limit', () => {
    render(<StreamingText text={fenced('mermaid', longFlowchart(500))} />)

    expect(screen.getByText('The diagram is too long to draw.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Draw diagram' })).toBeNull()
  })

  it('keeps a Mermaid block that is still streaming as text', () => {
    render(<StreamingText text={['```mermaid', FLOWCHART].join('\n')} isStreaming />)

    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(/flowchart TB/u)).toBeInTheDocument()
  })
})
