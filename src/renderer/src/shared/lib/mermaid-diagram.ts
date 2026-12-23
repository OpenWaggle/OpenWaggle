import type { DiagramColors } from 'beautiful-mermaid'

/**
 * Draws a fenced ```mermaid block as a picture. beautiful-mermaid (the same renderer as the docs
 * site, `website/src/lib/markdown-mermaid.ts`) lays the diagram out in pure JavaScript and returns
 * SVG text. The SVG is shown through an `<img>` data URL, never put in the page: an image runs no
 * script and loads nothing from the network, so agent-written labels and `style` lines cannot
 * reach the renderer. Its colours are the current appearance's, read when it is drawn.
 */

export type MermaidDrawing =
  | {
      readonly kind: 'diagram'
      readonly src: string
      readonly width: number
      readonly height: number
    }
  | { readonly kind: 'not-drawn'; readonly reason: string }

/** Longer sources are left as text: ELK lays out on the renderer's thread. */
const MAX_SOURCE_CHARS = 20_000
const CACHE_LIMIT = 64
const IMAGE_MIME_PREFIX = 'data:image/svg+xml;charset=utf-8,'

type PaletteOption = keyof DiagramColors

/** Diagram colour → the app token it reads, as on the docs site. */
const PALETTE_TOKENS: readonly (readonly [PaletteOption, string])[] = [
  ['bg', '--color-bg-secondary'],
  ['fg', '--color-text-primary'],
  ['line', '--color-text-tertiary'],
  ['accent', '--color-accent'],
  ['muted', '--color-text-tertiary'],
  ['surface', '--color-bg-tertiary'],
  ['border', '--color-border-light'],
]

// beautiful-mermaid's <style> block imports its font from Google Fonts; an image would not load
// it anyway, and the app's text is the system font.
const FONT_IMPORT = /@import url\([^)]*\);\s*/gu
const FONT_FAMILY = /font-family:\s*'Inter',\s*/gu
const SVG_SIZE = /<svg [^>]*\bwidth="(?<width>[\d.]+)"[^>]*\bheight="(?<height>[\d.]+)"/u
const UNSUPPORTED_HEADER_MESSAGE = 'Invalid mermaid header'

const drawings = new Map<string, ReturnType<typeof draw>>()

/** The first word of the diagram's header line, after `%%` comments: `flowchart`, `erDiagram`. */
export function mermaidDiagramKind(source: string) {
  for (const line of source.split('\n')) {
    const trimmed = line.trim()
    if (trimmed && !trimmed.startsWith('%%')) return trimmed.split(/\s/u)[0] ?? ''
  }
  return ''
}

/** The current appearance's diagram colours, from the document's design tokens. */
function currentPalette() {
  const styles = getComputedStyle(document.documentElement)
  const palette: Partial<Record<PaletteOption, string>> = {}
  for (const [option, token] of PALETTE_TOKENS) {
    const value = styles.getPropertyValue(token).trim()
    // A missing token leaves beautiful-mermaid's own colour.
    if (value) palette[option] = value
  }
  return palette
}

/** SVG text from beautiful-mermaid → an image the page can show. */
function mermaidSvgImage(svg: string) {
  const size = SVG_SIZE.exec(svg)?.groups
  const width = Number(size?.width)
  const height = Number(size?.height)
  if (!(width > 0 && height > 0)) {
    return { kind: 'not-drawn', reason: 'The diagram came out empty.' } satisfies MermaidDrawing
  }
  const image = svg.replace(FONT_IMPORT, '').replace(FONT_FAMILY, 'font-family: ')
  return {
    kind: 'diagram',
    src: `${IMAGE_MIME_PREFIX}${encodeURIComponent(image)}`,
    width: Math.ceil(width),
    height: Math.ceil(height),
  } satisfies MermaidDrawing
}

function notDrawnReason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith(UNSUPPORTED_HEADER_MESSAGE)) {
    return 'Only flowchart, state, sequence, class, ER and XY chart diagrams are drawn.'
  }
  return `The diagram could not be drawn: ${message}`
}

async function draw(source: string) {
  if (source.length > MAX_SOURCE_CHARS) {
    return {
      kind: 'not-drawn',
      reason: 'The diagram is too long to draw.',
    } satisfies MermaidDrawing
  }
  try {
    const { renderMermaidSVG } = await import('beautiful-mermaid')
    return mermaidSvgImage(renderMermaidSVG(source, { ...currentPalette(), transparent: true }))
  } catch (error) {
    return { kind: 'not-drawn', reason: notDrawnReason(error) } satisfies MermaidDrawing
  }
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
  const drawing = draw(trimmed)
  drawings.set(key, drawing)
  if (drawings.size > CACHE_LIMIT) {
    const oldest = drawings.keys().next()
    if (!oldest.done) drawings.delete(oldest.value)
  }
  return drawing
}
