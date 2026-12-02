import { BROWSER_PREVIEW_ANNOTATION_STYLE_PROPERTIES } from '@shared/types/browser-preview-controls'

/** Marks every node the picker adds to the page, so page tooling can ignore them. */
export const OVERLAY_ATTRIBUTE = 'data-openwaggle-browser-annotation-ui'
/** Set on `<html>` while the picker runs; the cursor style keys off it. */
export const TOOL_ATTRIBUTE = 'data-openwaggle-annotation-tool'
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

export const MAX_ELEMENTS = 20
export const MAX_REGIONS = 20
export const MAX_STROKES = 20
export const MAX_STROKE_POINTS = 256
export const MAX_STACK_FRAMES = 16
export const MAX_MARQUEE_CANDIDATES = 800
export const MAX_MARQUEE_SAMPLES = 196
export const MAX_TEXT = 500
export const MAX_SELECTOR = 2048
export const MAX_HTML = 4000
export const MAX_STYLES = 4000
export const MAX_SOURCE = 2048
export const MAX_SOURCE_POSITION = 10_000_000
export const MAX_COMPONENT = 256
export const MAX_STYLE_VALUE = 512
/** Colour, line height and drawing colour text. */
export const MAX_SHORT_VALUE = 64
export const MAX_PAGE_URL = 8192
export const MAX_PAGE_TITLE = 512
export const CAPTURE_PADDING = 20
export const MIN_REGION_SIZE = 3
export const DEFAULT_STROKE_WIDTH = 4
export const MAX_STROKE_WIDTH = 24
export const MIN_POINT_DISTANCE = 2
export const DEFAULT_DRAW_COLOR = '#3b82f6'
export const CONTENT_Z_INDEX = 1
export const CHROME_Z_INDEX = 10
export const OVERLAY_Z_INDEX = 2_147_483_646

/** The properties the style editor may change, in the payload's vocabulary. */
export const STYLE_PROPERTIES = BROWSER_PREVIEW_ANNOTATION_STYLE_PROPERTIES

/** The computed properties recorded in each picked element's style snapshot. */
export const CONTEXT_STYLE_PROPERTIES = [
  'display',
  'position',
  'width',
  'height',
  'margin',
  'padding',
  'gap',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'color',
  'background-color',
  'border',
  'border-radius',
  'opacity',
] as const

/** A drawing or text colour the colour inputs accept as-is. */
export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/iu
