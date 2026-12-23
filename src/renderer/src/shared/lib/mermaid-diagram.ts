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
/** A renderer chunk that failed to load is tried again by a block mounted after this. */
const LOAD_RETRY_DELAY_MS = 30_000
const FRONTMATTER_FENCE = '---'
const drawings = new Map<string, ReturnType<typeof draw>>()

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

async function drawNow(source: string, key: string, appearance: string) {
  const drawing = await import('./mermaid-draw').catch(() => {
    // A chunk that failed to load is not this diagram's fault. The entry stays for a while, so
    // the mounted block shows why instead of suspending on a new promise each time it renders.
    setTimeout(() => drawings.delete(key), LOAD_RETRY_DELAY_MS)
    return null
  })
  if (!drawing) {
    return {
      kind: 'not-drawn',
      reason: 'The diagram renderer did not load.',
    } satisfies MermaidDrawing
  }
  await nextTask()
  const image = drawing.drawMermaidImage(source)
  // Colours are read when it is drawn; drawn in another appearance, it is not kept for this one.
  if (currentAppearanceName() !== appearance) drawings.delete(key)
  return image
}

function draw(source: string, key: string, appearance: string) {
  const drawing = previousDraw.then(() => drawNow(source, key, appearance))
  previousDraw = drawing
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
