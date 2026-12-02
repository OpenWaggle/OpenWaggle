import type { BrowserPreviewAnnotationRect } from '@shared/types/browser-preview-controls'
import { MAX_ELEMENTS } from './element-picker-constants'
import { elementRect, unionRects } from './element-picker-geometry'
import { targetCount } from './element-picker-session'
import type { EditorPosition, PickerSession } from './element-picker-types'

/** Gap between the editor and the annotation, and between the editor and the viewport edge. */
const EDITOR_MARGIN = 8

function annotationRects(session: PickerSession) {
  return [
    ...Array.from(session.selected.values(), (target) => elementRect(target.element)),
    ...session.regions.map((region) => region.rect),
    ...session.strokes.map((stroke) => stroke.bounds),
  ]
}

/** How far a candidate editor position would spill out of the viewport. */
function overflow(candidate: EditorPosition, editorRect: DOMRect) {
  return (
    Math.max(0, -candidate.left) +
    Math.max(0, -candidate.top) +
    Math.max(0, candidate.left + editorRect.width - window.innerWidth) +
    Math.max(0, candidate.top + editorRect.height - window.innerHeight)
  )
}

/** Right of, left of, below, then above the annotation: whichever spills least. */
function placeBesideAnnotation(bounds: BrowserPreviewAnnotationRect, editorRect: DOMRect) {
  const candidates: EditorPosition[] = [
    { left: bounds.x + bounds.width + EDITOR_MARGIN, top: bounds.y },
    { left: bounds.x - editorRect.width - EDITOR_MARGIN, top: bounds.y },
    {
      left: bounds.x + bounds.width - editorRect.width,
      top: bounds.y + bounds.height + EDITOR_MARGIN,
    },
    {
      left: bounds.x + bounds.width - editorRect.width,
      top: bounds.y - editorRect.height - EDITOR_MARGIN,
    },
  ]
  return candidates.reduce((best, candidate) =>
    overflow(candidate, editorRect) < overflow(best, editorRect) ? candidate : best,
  )
}

function clampToViewport(position: EditorPosition, editorRect: DOMRect) {
  return {
    left: Math.min(
      Math.max(EDITOR_MARGIN, position.left),
      Math.max(EDITOR_MARGIN, window.innerWidth - editorRect.width - EDITOR_MARGIN),
    ),
    top: Math.min(
      Math.max(EDITOR_MARGIN, position.top),
      Math.max(EDITOR_MARGIN, window.innerHeight - editorRect.height - EDITOR_MARGIN),
    ),
  }
}

function layoutEditor(session: PickerSession) {
  const { editor } = session.dom
  session.layoutFrame = null
  if (editor.style.display === 'none') return
  const bounds = unionRects(annotationRects(session), 0)
  if (!bounds) return
  const editorRect = editor.getBoundingClientRect()
  const position =
    !session.editorExpanded || !session.editorPosition
      ? placeBesideAnnotation(bounds, editorRect)
      : session.editorPosition
  const applied = clampToViewport(position, editorRect)
  editor.style.left = `${String(applied.left)}px`
  editor.style.top = `${String(applied.top)}px`
  if (session.editorExpanded) session.editorPosition = applied
}

/** Places the editor on the next frame, replacing any placement already queued. */
export function queueEditorLayout(session: PickerSession) {
  if (session.layoutFrame !== null) window.cancelAnimationFrame(session.layoutFrame)
  session.layoutFrame = window.requestAnimationFrame(() => layoutEditor(session))
}

function statusText(session: PickerSession, message: string) {
  if (message) return message
  const count = targetCount(session)
  if (count === 0) return 'Choose a target'
  return `${String(count)} target${count === 1 ? '' : 's'}`
}

/** Refreshes the status text, the editor's visibility and the controls that need a target. */
export function updateStatus(session: PickerSession, message = '') {
  const { status, editor, attachButton, expandButton, stylePanel, comment } = session.dom
  const count = targetCount(session)
  const atLimit = session.selected.size >= MAX_ELEMENTS
  status.textContent = statusText(session, message)
  status.classList.toggle('limit', atLimit || message.includes('limit'))
  editor.style.display = count > 0 ? 'block' : 'none'
  attachButton.disabled = count === 0
  expandButton.disabled = session.selected.size === 0
  stylePanel.setAttribute('data-has-elements', session.selected.size > 0 ? 'true' : 'false')
  queueEditorLayout(session)
  if (count > 0 && !session.editorWasShown) {
    session.editorWasShown = true
    window.setTimeout(() => comment.focus({ preventScroll: true }), 0)
  }
}
