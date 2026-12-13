import type { BrowserPreviewElementContext } from '@shared/types/browser-preview-controls'
import { attributionFor } from './element-picker-attribution'
import {
  CONTEXT_STYLE_PROPERTIES,
  MAX_HTML,
  MAX_SELECTOR,
  MAX_STYLE_VALUE,
  MAX_STYLES,
  MAX_TEXT,
} from './element-picker-constants'
import { cleanMultiline, cleanText, elementRect } from './element-picker-geometry'

const MAX_SELECTOR_DEPTH = 8
const MAX_DESCRIBED_ID = 80
const MAX_DESCRIBED_CLASSES = 2
const MAX_DESCRIBED_CLASS = 60
const MAX_DESCRIPTION = 280
const MAX_TAG_NAME = 64
const MAX_ID = 512
const MAX_CLASS = 128
const MAX_CLASSES = 16
const MAX_ROLE = 128

function escapeCss(value: string) {
  if ('CSS' in globalThis && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/[^a-zA-Z0-9_-]/gu, (character) => `\\${character}`)
}

/** Whether the document can list every element at a point; the picker falls back without it. */
export function canListElementsAtPoint() {
  return typeof Reflect.get(document, 'elementsFromPoint') === 'function'
}

/** The topmost page element at a viewport point, skipping the overlay, `<html>` and `<body>`. */
export function targetAt(host: Element, x: number, y: number) {
  const candidates = canListElementsAtPoint()
    ? document.elementsFromPoint(x, y)
    : [document.elementFromPoint(x, y)]
  for (const candidate of candidates) {
    if (!(candidate instanceof Element)) continue
    if (
      candidate === host ||
      candidate === document.documentElement ||
      candidate === document.body
    ) {
      continue
    }
    return candidate
  }
  return null
}

/** `#id` when the element has one, else a tag path with `:nth-of-type` where siblings share it. */
export function selectorFor(element: Element) {
  if (element.id) return `#${escapeCss(element.id)}`.slice(0, MAX_SELECTOR)
  const parts: string[] = []
  let current: Element | null = element
  while (current instanceof Element && parts.length < MAX_SELECTOR_DEPTH) {
    const node: Element = current
    const tag = node.tagName.toLowerCase()
    let part = tag
    const parent = node.parentElement
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (candidate) => candidate.tagName === node.tagName,
      )
      if (siblings.length > 1) part += `:nth-of-type(${String(siblings.indexOf(node) + 1)})`
    }
    parts.unshift(part)
    if (tag === 'body' || tag === 'html') break
    current = parent
  }
  return (parts.join(' > ') || element.tagName.toLowerCase()).slice(0, MAX_SELECTOR)
}

/** The short `tag#id.class` label shown over a selected element. */
export function describeElement(element: Element) {
  const tag = element.tagName.toLowerCase()
  const id = element.id ? `#${cleanText(element.id, MAX_DESCRIBED_ID)}` : ''
  const classes = Array.from(element.classList)
    .slice(0, MAX_DESCRIBED_CLASSES)
    .map((name) => `.${cleanText(name, MAX_DESCRIBED_CLASS)}`)
    .join('')
  return cleanText(tag + id + classes, MAX_DESCRIPTION)
}

function styleSnapshot(element: Element) {
  try {
    const computed = getComputedStyle(element)
    const lines = CONTEXT_STYLE_PROPERTIES.map(
      (property) => `${property}: ${computed.getPropertyValue(property).trim()};`,
    )
    const inline = element.getAttribute('style')
    if (inline) lines.unshift(`inline: ${cleanMultiline(inline, MAX_STYLE_VALUE)}`)
    return cleanMultiline(lines.join('\n'), MAX_STYLES)
  } catch {
    return ''
  }
}

/** What the payload records about a picked element. */
export function contextFor(element: Element) {
  // `innerText` exists only on HTML elements; an SVG element falls back to its text content.
  const innerText: unknown = Reflect.get(element, 'innerText')
  const text = cleanText(innerText || element.textContent, MAX_TEXT)
  const accessibleName = cleanText(
    element.getAttribute('aria-label') ||
      element.getAttribute('alt') ||
      element.getAttribute('title') ||
      text,
    MAX_TEXT,
  )
  const attribution = attributionFor(element)
  const context: BrowserPreviewElementContext = {
    selector: selectorFor(element),
    tagName: element.tagName.toLowerCase().slice(0, MAX_TAG_NAME),
    id: element.id ? cleanText(element.id, MAX_ID) : null,
    classes: Array.from(element.classList, (name) => cleanText(name, MAX_CLASS))
      .filter(Boolean)
      .slice(0, MAX_CLASSES),
    role: cleanText(element.getAttribute('role'), MAX_ROLE) || null,
    accessibleName: accessibleName || null,
    text,
    rect: elementRect(element),
    htmlPreview: cleanMultiline(element.outerHTML, MAX_HTML),
    componentName: attribution.componentName,
    source: attribution.source,
    stack: attribution.stack,
    styles: styleSnapshot(element),
    pickedAt: new Date().toISOString(),
  }
  return context
}
