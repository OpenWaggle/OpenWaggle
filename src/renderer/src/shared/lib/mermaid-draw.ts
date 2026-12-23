import type { DiagramColors } from 'beautiful-mermaid'
import { renderMermaidSVG } from 'beautiful-mermaid'
import type { MermaidDrawing } from './mermaid-diagram'

// Part of the lazy Mermaid chunk, with beautiful-mermaid and ELK (`mermaid-diagram.ts`).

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
const FRONTMATTER = /^---\r?\n(?:[\s\S]*?\r?\n)?---\r?\n/u
/** Mermaid's own header forms that beautiful-mermaid refuses: no direction, `;`, a first statement. */
const FLOWCHART_HEADER =
  /^(?<keyword>graph|flowchart)(?=[\s;]|$)(?:\s+(?<direction>TD|TB|LR|BT|RL|[<>^v])(?=[\s;]|$))?\s*;?\s*(?<rest>.*)$/iu
const DEFAULT_DIRECTION = 'TD'
const FRONTMATTER_FENCE = '---'
/** Mermaid's arrow directions. */
const ARROW_DIRECTIONS: Readonly<Record<string, string>> = {
  v: 'TD',
  '^': 'BT',
  '>': 'LR',
  '<': 'RL',
}

function headerDirection(direction: string | undefined) {
  if (!direction) return DEFAULT_DIRECTION
  return ARROW_DIRECTIONS[direction.toLowerCase()] ?? direction.toUpperCase()
}

/** Rewrites what Mermaid accepts and beautiful-mermaid does not into the form it reads. */
function normalizedSource(source: string) {
  const lines = source.replace(FRONTMATTER, '').split(/\r?\n/u)
  const headerIndex = lines.findIndex((line) => line.trim() && !line.trim().startsWith('%%'))
  const header = FLOWCHART_HEADER.exec(lines[headerIndex]?.trim() ?? '')?.groups
  if (header?.keyword) {
    const rest = header.rest ? [header.rest] : []
    lines.splice(headerIndex, 1, `${header.keyword} ${headerDirection(header.direction)}`, ...rest)
  }
  return lines.join('\n')
}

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
function mermaidSvgImage(svg: string, alt: string) {
  const size = SVG_SIZE.exec(svg)?.groups
  const width = Number(size?.width)
  const height = Number(size?.height)
  if (!(width > 0 && height > 0)) {
    return { kind: 'not-drawn', reason: 'The diagram came out empty.' } satisfies MermaidDrawing
  }
  const image = svg.replace(FONT_IMPORT, '').replace(FONT_FAMILY, 'font-family: ')
  return {
    kind: 'diagram',
    alt,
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

/** Lays `source` out in the current appearance's colours, synchronously. */
export function drawMermaidImage(source: string) {
  try {
    const type = mermaidDiagramKind(source)
    return mermaidSvgImage(
      renderMermaidSVG(normalizedSource(source), { ...currentPalette(), transparent: true }),
      type ? `Mermaid ${type} diagram` : 'Mermaid diagram',
    )
  } catch (error) {
    return { kind: 'not-drawn', reason: notDrawnReason(error) } satisfies MermaidDrawing
  }
}
