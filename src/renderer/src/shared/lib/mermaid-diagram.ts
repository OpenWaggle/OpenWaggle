/**
 * Draws a fenced ```mermaid block as a picture. beautiful-mermaid (the same renderer as the docs
 * site, `website/src/lib/markdown-mermaid.ts`) lays the diagram out in pure JavaScript and returns
 * SVG text. The SVG is shown through an `<img>` data URL, never put in the page: an image runs no
 * script and loads nothing from the network, so agent-written labels and `style` lines cannot
 * reach the renderer. Its colours are the current appearance's, read when it is drawn. The
 * drawing code (`mermaid-draw.ts`) and the library load on the first diagram.
 */

export type MermaidDrawing =
  | {
      readonly kind: 'diagram'
      readonly src: string
      readonly width: number
      readonly height: number
    }
  | { readonly kind: 'not-drawn'; readonly reason: string }

/**
 * ELK lays out on the renderer's thread, and its cost grows faster than the source: about 0.2 s
 * for 3,700 characters, 0.8 s for 12,000 and 4.5 s for 25,000 (Bun, December 2026). A longer
 * source waits for a press; past the second limit it stays text.
 */
const MAX_AUTO_DRAW_CHARS = 6_000
const MAX_SOURCE_CHARS = 20_000
const CACHE_LIMIT = 64
const drawings = new Map<string, ReturnType<typeof draw>>()

/** The first word of the diagram's header line, after `%%` comments: `flowchart`, `erDiagram`. */
export function mermaidDiagramKind(source: string) {
  for (const line of source.split('\n')) {
    const trimmed = line.trim()
    if (trimmed && !trimmed.startsWith('%%')) return trimmed.split(/\s/u)[0] ?? ''
  }
  return ''
}

/** Whether a block draws by itself, on a press, or not at all. */
export function mermaidDrawPolicy(source: string) {
  const length = source.trim().length
  if (length > MAX_SOURCE_CHARS) return 'too-long'
  return length > MAX_AUTO_DRAW_CHARS ? 'on-request' : 'auto'
}

async function draw(source: string, key: string) {
  const drawing = await import('./mermaid-draw').catch(() => {
    // A chunk that failed to load is not this diagram's fault: the next mount tries again.
    drawings.delete(key)
    return null
  })
  return (
    drawing?.drawMermaidImage(source) ??
    ({
      kind: 'not-drawn',
      reason: 'The diagram renderer did not load.',
    } satisfies MermaidDrawing)
  )
}

/**
 * The drawing of `source` in `appearance`. The same promise is returned for the same pair, so a
 * block that remounts (the transcript window, a theme switch back) does not draw again.
 */
export function drawMermaid(source: string, appearance: string) {
  const trimmed = source.trim()
  const key = `${appearance}\n${trimmed}`
  const cached = drawings.get(key)
  if (cached) {
    drawings.delete(key)
    drawings.set(key, cached)
    return cached
  }
  const drawing = draw(trimmed, key)
  drawings.set(key, drawing)
  if (drawings.size > CACHE_LIMIT) {
    const oldest = drawings.keys().next()
    if (!oldest.done) drawings.delete(oldest.value)
  }
  return drawing
}
