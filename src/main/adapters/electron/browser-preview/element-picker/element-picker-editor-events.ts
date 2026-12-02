import { HEX_COLOR_PATTERN, MAX_STROKE_WIDTH } from './element-picker-constants'
import { queueEditorLayout } from './element-picker-editor-layout'
import { isOverlayEvent } from './element-picker-session'
import { selectTool } from './element-picker-tools'
import type { PickerSession, PickerTool } from './element-picker-types'

/** The comment box grows with its text up to this height, then scrolls. */
const MAX_COMMENT_HEIGHT = 96
const PRIMARY_BUTTON = 0
const TOOL_SHORTCUTS = new Map<string, PickerTool>([
  ['v', 'select'],
  ['r', 'marquee'],
  ['d', 'draw'],
  ['e', 'erase'],
])

/** Page-level keys: Escape cancels from anywhere; V, R, D and E pick a tool. */
export function handleKeyDown(session: PickerSession, event: KeyboardEvent, cancel: () => void) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    cancel()
    return
  }
  if (isOverlayEvent(session, event)) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
  const nextTool = TOOL_SHORTCUTS.get(event.key.toLowerCase())
  if (!nextTool) return
  event.preventDefault()
  event.stopImmediatePropagation()
  selectTool(session, nextTool)
}

function resizeComment(session: PickerSession) {
  const { comment } = session.dom
  comment.style.height = 'auto'
  const heightValue = Math.min(comment.scrollHeight, MAX_COMMENT_HEIGHT)
  comment.style.height = `${String(heightValue)}px`
  comment.style.overflowY = comment.scrollHeight > MAX_COMMENT_HEIGHT ? 'auto' : 'hidden'
  queueEditorLayout(session)
}

function toggleExpanded(session: PickerSession) {
  const { editor, expandButton } = session.dom
  if (session.selected.size === 0) return
  session.editorExpanded = !session.editorExpanded
  const expanded = session.editorExpanded
  const label = expanded ? 'Collapse style editor' : 'Expand style editor'
  editor.setAttribute('data-expanded', expanded ? 'true' : 'false')
  expandButton.setAttribute('aria-expanded', expanded ? 'true' : 'false')
  expandButton.setAttribute('aria-label', label)
  expandButton.title = label
  if (expanded) {
    const rect = editor.getBoundingClientRect()
    session.editorPosition = { left: rect.left, top: rect.top }
    session.syncStyleControls()
  } else session.editorPosition = null
  queueEditorLayout(session)
}

/** Lets the expanded editor be dragged by its handle. */
function installEditorDrag(session: PickerSession) {
  const { dragHandle, editor } = session.dom
  dragHandle.addEventListener('pointerdown', (event) => {
    if (!session.editorExpanded || event.button !== PRIMARY_BUTTON) return
    const rect = editor.getBoundingClientRect()
    session.editorDrag = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    }
    dragHandle.setPointerCapture(event.pointerId)
    event.preventDefault()
  })
  dragHandle.addEventListener('pointermove', (event) => {
    const drag = session.editorDrag
    if (!drag || drag.pointerId !== event.pointerId) return
    session.editorPosition = {
      left: event.clientX - drag.offsetX,
      top: event.clientY - drag.offsetY,
    }
    queueEditorLayout(session)
    event.preventDefault()
  })
  const finishEditorDrag = (event: PointerEvent) => {
    if (!session.editorDrag || session.editorDrag.pointerId !== event.pointerId) return
    session.editorDrag = null
    if (dragHandle.hasPointerCapture(event.pointerId)) {
      dragHandle.releasePointerCapture(event.pointerId)
    }
    event.preventDefault()
  }
  dragHandle.addEventListener('pointerup', finishEditorDrag)
  dragHandle.addEventListener('pointercancel', finishEditorDrag)
}

/** The drawing colour and width inputs in the toolbar. */
function installDrawOptions(session: PickerSession) {
  const { drawColorInput, drawWidthInput } = session.dom
  drawColorInput.addEventListener('input', () => {
    if (HEX_COLOR_PATTERN.test(drawColorInput.value)) session.drawColor = drawColorInput.value
  })
  drawWidthInput.addEventListener('input', () => {
    const value = Number(drawWidthInput.value)
    if (Number.isFinite(value)) {
      session.drawWidth = Math.max(1, Math.min(MAX_STROKE_WIDTH, Math.round(value)))
    }
  })
}

/**
 * Wires the editor and toolbar controls. Keys typed in the editor stay in the editor; Enter
 * without Shift submits.
 */
export function installEditorEvents(
  session: PickerSession,
  actions: { readonly submit: () => void; readonly cancel: () => void },
) {
  const { comment, editor, expandButton, attachButton, cancelButton } = session.dom
  comment.addEventListener('input', () => resizeComment(session))
  editor.addEventListener('keydown', (event) => {
    event.stopImmediatePropagation()
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    actions.submit()
  })
  expandButton.addEventListener('click', () => toggleExpanded(session))
  installEditorDrag(session)
  attachButton.addEventListener('click', actions.submit)
  cancelButton.addEventListener('click', actions.cancel)
  installDrawOptions(session)
}
