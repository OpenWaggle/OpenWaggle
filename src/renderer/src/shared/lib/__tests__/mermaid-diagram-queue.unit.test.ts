import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawMermaid } from '../mermaid-diagram'

const draws = vi.hoisted(() => {
  const sources: string[] = []
  return { sources, throwFor: '' }
})

vi.mock('../mermaid-draw', () => ({
  drawMermaidImage: (source: string) => {
    if (source === draws.throwFor) throw new Error('layout crashed')
    draws.sources.push(source)
    return { kind: 'diagram', alt: 'Mermaid diagram', src: `data:${source}`, width: 1, height: 1 }
  },
}))

const TEMPORARY_ENTRY_MS = 30_000
let shownAppearance = 'dark'
const MAX_TIMER_STEPS = 200
const TASK_STEP_MS = 1
const CACHE_LIMIT = 64

/** Runs fake timers until `drawing` settles: each draw waits for a task of its own. */
async function settled<T>(drawing: Promise<T>) {
  let done = false
  void drawing.finally(() => {
    done = true
  })
  for (let step = 0; step < MAX_TIMER_STEPS && !done; step += 1) {
    await vi.advanceTimersByTimeAsync(TASK_STEP_MS)
  }
  return drawing
}

describe('mermaid-diagram draw queue', () => {
  // Vitest loads a module with real timers; under fake ones the first `import()` never settles.
  beforeAll(async () => {
    await import('../mermaid-draw')
  })

  beforeEach(() => {
    draws.sources = []
    draws.throwFor = ''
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

  it('reports a draw that throws and goes on with the next one', async () => {
    vi.useFakeTimers()
    draws.throwFor = 'flowchart TD\n  G --> H'
    const failed = drawMermaid(draws.throwFor, 'dark')
    const next = drawMermaid('flowchart TD\n  I --> J', 'dark')

    await expect(settled(failed)).resolves.toEqual({
      kind: 'not-drawn',
      reason: 'The diagram could not be drawn: layout crashed',
    })
    await expect(settled(next)).resolves.toMatchObject({ kind: 'diagram' })

    // Temporary: a later mount tries again.
    await vi.advanceTimersByTimeAsync(TEMPORARY_ENTRY_MS)
    const retry = drawMermaid(draws.throwFor, 'dark')
    expect(retry).not.toBe(failed)
    await settled(retry)
  })

  it('lets an expiring entry remove only itself, never a newer drawing', async () => {
    vi.useFakeTimers()
    const source = 'flowchart TD\n  K --> L'
    const stale = drawMermaid(source, 'dark')
    shownAppearance = 'light'
    await settled(stale)

    // A cache's worth of other diagrams push the stale entry out, then the block draws again in its appearance.
    const others = Array.from({ length: CACHE_LIMIT }, (_, index) =>
      drawMermaid(`flowchart TD\n  N${String(index)}`, 'light'),
    )
    shownAppearance = 'dark'
    const fresh = drawMermaid(source, 'dark')
    expect(fresh).not.toBe(stale)
    await settled(fresh)
    await Promise.all(others)
    await vi.advanceTimersByTimeAsync(TEMPORARY_ENTRY_MS)

    expect(drawMermaid(source, 'dark')).toBe(fresh)
  })
})
