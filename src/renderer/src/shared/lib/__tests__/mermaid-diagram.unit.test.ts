import { afterEach, describe, expect, it, vi } from 'vitest'
import { drawMermaid, mermaidDiagramKind, mermaidDrawPolicy } from '../mermaid-diagram'

// The drawing chunk fails to load, as after an app update replaced the renderer's files.
vi.mock('../mermaid-draw', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

const RETRY_DELAY_MS = 30_000

describe('mermaid-diagram', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  // A failed load deleted its cache entry at once, so the mounted block got a new promise on
  // every render and suspended forever instead of saying why.
  it('keeps a failed renderer load for the mounted block, then tries again', async () => {
    vi.useFakeTimers()
    const source = 'flowchart TD\n  A --> B'
    const first = drawMermaid(source, 'dark')

    await expect(first).resolves.toEqual({
      kind: 'not-drawn',
      reason: 'The diagram renderer did not load.',
    })
    expect(drawMermaid(source, 'dark')).toBe(first)

    vi.advanceTimersByTime(RETRY_DELAY_MS)
    expect(drawMermaid(source, 'dark')).not.toBe(first)
  })

  it.each([
    ['flowchart TD\n  A --> B', 'flowchart'],
    ['%% alt: Steps\nsequenceDiagram\n  A->>B: hi', 'sequenceDiagram'],
    ['---\ntitle: Plan\n---\nflowchart LR;\n  A --> B', 'flowchart'],
    ['graph TD; A-->B', 'graph'],
    ['', ''],
  ])('reads the diagram kind of %j as %j', (source, kind) => {
    expect(mermaidDiagramKind(source)).toBe(kind)
  })

  it.each([
    [6_000, 'auto'],
    [6_001, 'on-request'],
    [20_000, 'on-request'],
    [20_001, 'too-long'],
  ])('draws a %i-character source %s', (length, policy) => {
    expect(mermaidDrawPolicy(`flowchart TD\n${'A'.repeat(length - 'flowchart TD\n'.length)}`)).toBe(
      policy,
    )
  })
})
