import { currentAppearanceName } from './appearance'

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
/** A failed chunk load, or colours of another appearance, are dropped after this. */
const TEMPORARY_ENTRY_MS = 30_000
const FRONTMATTER_FENCE = '---'
const drawings = new Map<string, Promise<MermaidDrawing>>()

/** The first word of the diagram's header line, after frontmatter and `%%` comments. */
export function mermaidDiagramKind(source: string) {
  let inFrontmatter = false
  for (const [index, line] of source.trim().split('\n').entries()) {
    const trimmed = line.trim()
    if (trimmed === FRONTMATTER_FENCE && (index === 0 || inFrontmatter)) {
      inFrontmatter = !inFrontmatter
      continue
    }
    if (inFrontmatter || !trimmed || trimmed.startsWith('%%')) continue
    return trimmed.split(/[\s;]/u)[0] ?? ''
  }
  return ''
}

/** Whether a block draws by itself, on a press, or not at all. */
export function mermaidDrawPolicy(source: string) {
  const length = source.trim().length
  if (length > MAX_SOURCE_CHARS) return 'too-long'
  return length > MAX_AUTO_DRAW_CHARS ? 'on-request' : 'auto'
}

/** Draws run one at a time, each in a task of its own, so the window paints between them. */
let previousDraw: Promise<unknown> = Promise.resolve()

function nextTask() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

/** The drawing, and whether it stays cached for good or only for `TEMPORARY_ENTRY_MS`. */
async function drawNow(source: string, appearance: string) {
  const drawing = await import('./mermaid-draw').catch(() => null)
  if (!drawing) {
    // A chunk that failed to load is not this diagram's fault: a later mount tries again.
    const result = {
      kind: 'not-drawn',
      reason: 'The diagram renderer did not load.',
    } satisfies MermaidDrawing
    return { result, lasting: false }
  }
  await nextTask()
  const result = drawing.drawMermaidImage(source)
  // Colours are read when it is drawn; drawn in another appearance, it is not kept for this one.
  return { result, lasting: currentAppearanceName() === appearance }
}

function draw(source: string, key: string, appearance: string) {
  const queued = previousDraw
    .then(() => drawNow(source, appearance))
    .catch((error: unknown) => {
      // Nothing in a draw is expected to throw; if it does, say so and let the queue go on.
      const message = error instanceof Error ? error.message : String(error)
      const result = {
        kind: 'not-drawn',
        reason: `The diagram could not be drawn: ${message}`,
      } satisfies MermaidDrawing
      return { result, lasting: false }
    })
  previousDraw = queued
  const drawing: Promise<MermaidDrawing> = queued.then(({ result, lasting }) => {
    // A temporary entry stays a while, so the mounted block reads this result instead of
    // suspending on a new promise each time it renders.
    if (!lasting) {
      setTimeout(() => {
        if (drawings.get(key) === drawing) drawings.delete(key)
      }, TEMPORARY_ENTRY_MS)
    }
    return result
  })
  return drawing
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
  const drawing = draw(trimmed, key, appearance)
  drawings.set(key, drawing)
  if (drawings.size > CACHE_LIMIT) {
    const oldest = drawings.keys().next()
    if (!oldest.done) drawings.delete(oldest.value)
  }
  return drawing
}
