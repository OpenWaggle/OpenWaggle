import type {
  BrowserPreviewAnnotationElementTarget,
  BrowserPreviewElementPickPayload,
} from '@shared/types/browser-preview-controls'
import { BROWSER_PREVIEW_ANNOTATION_VERSION } from '@shared/types/browser-preview-controls'
import {
  MAX_ELEMENTS,
  MAX_PAGE_TITLE,
  MAX_PAGE_URL,
  MAX_REGIONS,
  MAX_STROKES,
  MAX_TEXT,
  STYLE_PROPERTIES,
} from './element-picker-constants'
import { contextFor } from './element-picker-element-context'
import { cleanText, elementRect, unionRects } from './element-picker-geometry'
import type { PickerSession } from './element-picker-types'

/** Context for each selected element still in the page, read now. */
function elementTargets(session: PickerSession) {
  const elements: BrowserPreviewAnnotationElementTarget[] = []
  for (const target of session.selected.values()) {
    if (!target.element.isConnected) continue
    elements.push({
      id: target.id,
      element: contextFor(target.element),
      rect: elementRect(target.element),
    })
  }
  return elements
}

/**
 * The annotation as the picker resolves it, or null when nothing it targets is still in the page.
 */
export function collectPickPayload(session: PickerSession) {
  const elements = elementTargets(session)
  const captureRect = unionRects([
    ...elements.map((target) => target.rect),
    ...session.regions.map((region) => region.rect),
    ...session.strokes.map((stroke) => stroke.bounds),
  ])
  if (!captureRect) return null
  const payload: BrowserPreviewElementPickPayload = {
    version: BROWSER_PREVIEW_ANNOTATION_VERSION,
    pageUrl: location.href.slice(0, MAX_PAGE_URL),
    pageTitle: document.title.slice(0, MAX_PAGE_TITLE),
    comment: cleanText(session.dom.comment.value, MAX_TEXT),
    elements,
    regions: session.regions.slice(0, MAX_REGIONS),
    strokes: session.strokes.slice(0, MAX_STROKES),
    styleChanges: Array.from(session.styleChanges.values()).slice(
      0,
      MAX_ELEMENTS * STYLE_PROPERTIES.length,
    ),
    captureRect,
  }
  return payload
}
