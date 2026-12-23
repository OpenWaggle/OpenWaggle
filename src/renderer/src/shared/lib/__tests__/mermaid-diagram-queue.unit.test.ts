import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawMermaid } from '../mermaid-diagram'

const draws = vi.hoisted(() => {
  const sources: string[] = []
  return { sources }
})

vi.mock('../mermaid-draw', () => ({
  drawMermaidImage: (source: string) => {
    draws.sources.push(source)
    return { kind: 'diagram', src: `data:${source}`, width: 1, height: 1 }
  },
}))

const TEMPORARY_ENTRY_MS = 30_000
let shownAppearance = 'dark'

describe('mermaid-diagram draw queue', () => {
  beforeEach(() => {
    draws.sources = []
    shownAppearance = 'dark'
    vi.stubGlobal('document', {
      documentElement: { getAttribute: () => shownAppearance },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // Every diagram of a reply drew in one long task, freezing the window until the last was done.
  it('draws one diagram per task, in order', async () => {
    const first = drawMermaid('flowchart TD\n  A --> B', 'dark')
    const second = drawMermaid('flowchart TD\n  C --> D', 'dark')

    await first
    expect(draws.sources).toEqual(['flowchart TD\n  A --> B'])
    await second
    expect(draws.sources).toEqual(['flowchart TD\n  A --> B', 'flowchart TD\n  C --> D'])
  })

  it('keeps a drawing made after the appearance changed only for a while', async () => {
    vi.useFakeTimers()
    const source = 'flowchart TD\n  E --> F'
    const drawing = drawMermaid(source, 'dark')
    shownAppearance = 'light'

    await vi.advanceTimersByTimeAsync(0)
    await drawing
    expect(drawMermaid(source, 'dark')).toBe(drawing)

    await vi.advanceTimersByTimeAsync(TEMPORARY_ENTRY_MS)
    const redraw = drawMermaid(source, 'dark')
    expect(redraw).not.toBe(drawing)
    await vi.advanceTimersByTimeAsync(0)
    await redraw
  })
})
