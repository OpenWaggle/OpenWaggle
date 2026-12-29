import type { VisualizationCheckFinding } from '@shared/types/inline-visualization-check'

const VIEWPORT_HEIGHT_UNIT = /(?<![\w.-])(?:\d+\.?\d*|\.\d+)(?:vh|dvh|svh|lvh|vb|vmax)(?![\w-])/giu
const SCRIPT_OR_STYLE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu
const SCRIPT_BLOCK = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/giu
const CSS_COMMENT = /\/\*[\s\S]*?\*\//gu
const HTML_COMMENT = /<!--[\s\S]*?-->/gu
const OPENING_TAG = /<[a-z][\w-]*\b[^>]*>/giu
const STYLE_ATTRIBUTE = /(?<![\w-])style\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)')/giu
const JS_STYLE_ASSIGNMENT =
  /(?:\.style\.[a-zA-Z_$][\w$]*\s*=|\.style\.setProperty\(\s*(?:"[^"]*"|'[^']*'|`[^`]*`)\s*,|\.setAttribute\(\s*["'`]style["'`]\s*,)\s*(?:"(?<dq>[^"\n]*)"|'(?<sq>[^'\n]*)'|`(?<bt>[^`]*)`)/gu

interface CssSlice {
  readonly text: string
  readonly offset: number
}

function blankPreservingLines(text: string) {
  return text.replaceAll(/[^\n]/gu, ' ')
}

function styleBlockSlices(contents: string) {
  const slices: CssSlice[] = []
  for (const match of contents.matchAll(STYLE_BLOCK)) {
    const body = match[1] ?? ''
    const bodyOffset = match.index + match[0].indexOf('>') + 1
    slices.push({ text: body.replaceAll(CSS_COMMENT, blankPreservingLines), offset: bodyOffset })
  }
  return slices
}

function styleAttributeSlices(contents: string) {
  const slices: CssSlice[] = []
  const markup = contents
    .replaceAll(SCRIPT_OR_STYLE_BLOCK, blankPreservingLines)
    .replaceAll(HTML_COMMENT, blankPreservingLines)
  for (const tagMatch of markup.matchAll(OPENING_TAG)) {
    for (const attrMatch of tagMatch[0].matchAll(STYLE_ATTRIBUTE)) {
      const value = attrMatch.groups?.dq ?? attrMatch.groups?.sq
      if (value === undefined) continue
      const valueOffset = attrMatch[0].length - value.length - 1
      slices.push({ text: value, offset: tagMatch.index + attrMatch.index + valueOffset })
    }
  }
  return slices
}

function scriptStyleSlices(contents: string) {
  const slices: CssSlice[] = []
  for (const scriptMatch of contents.matchAll(SCRIPT_BLOCK)) {
    const body = scriptMatch[1] ?? ''
    const bodyOffset = scriptMatch.index + scriptMatch[0].indexOf('>') + 1
    for (const assignMatch of body.matchAll(JS_STYLE_ASSIGNMENT)) {
      const value = assignMatch.groups?.dq ?? assignMatch.groups?.sq ?? assignMatch.groups?.bt
      if (value === undefined) continue
      const valueOffset = assignMatch[0].length - value.length - 1
      slices.push({ text: value, offset: bodyOffset + assignMatch.index + valueOffset })
    }
  }
  return slices
}

function cssContextSlices(contents: string) {
  return [
    ...styleBlockSlices(contents),
    ...styleAttributeSlices(contents),
    ...scriptStyleSlices(contents),
  ].toSorted((left, right) => left.offset - right.offset)
}

/**
 * Checks CSS contexts (`<style>` bodies, `style` attributes, and JS `.style` assignments) for
 * viewport-height units (`vh`, `dvh`, `svh`, `lvh`, `vb`, `vmax`), ignoring non-CSS text.
 */
export function viewportUnitFinding(contents: string) {
  let firstText: string | null = null
  let firstOffset = 0
  let uses = 0
  for (const slice of cssContextSlices(contents)) {
    for (const match of slice.text.matchAll(VIEWPORT_HEIGHT_UNIT)) {
      if (firstText === null) {
        firstText = match[0]
        firstOffset = slice.offset + match.index
      }
      uses += 1
    }
  }
  if (firstText === null) return null
  const line = contents.slice(0, firstOffset).split('\n').length
  return {
    severity: 'failure',
    code: 'viewport-height-unit',
    line,
    message: `"${firstText}" (${String(uses)} use${uses === 1 ? '' : 's'}) sizes the page from the viewport height. The frame is as tall as its content, so the page chases its own height. Use a fixed px height, an aspect-ratio, or let the content set the height (min-height in px is fine).`,
  } satisfies VisualizationCheckFinding
}
