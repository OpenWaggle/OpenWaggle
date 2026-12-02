import type { BrowserPreviewElementPickPayload } from '@shared/types/browser-preview-controls'
import { TOOL_ATTRIBUTE } from './element-picker-constants'
import { createPickerDom, viewportViewBox } from './element-picker-dom'
import { installStyleControls } from './element-picker-editor-controls'
import { handleKeyDown, installEditorEvents } from './element-picker-editor-events'
import { queueEditorLayout, updateStatus } from './element-picker-editor-layout'
import type { BrowserPreviewElementPickerState } from './element-picker-globals'
import { collectPickPayload } from './element-picker-payload'
import {
  handleClick,
  handlePointerDown,
  handlePointerMove,
  handlePointerUp,
  hideHover,
} from './element-picker-pointer'
import { restoreTargetStyles, updateSelectedVisual } from './element-picker-selection'
import { createPickerSession, targetCount } from './element-picker-session'
import { installToolButtons, refreshTool } from './element-picker-tools'
import type { PickerSession } from './element-picker-types'

type ResolvePick = (payload: BrowserPreviewElementPickPayload | null) => void

/** The page and window listeners a picker holds while it runs. */
interface PickerListeners {
  readonly pointerMove: (event: PointerEvent) => void
  readonly pointerDown: (event: PointerEvent) => void
  readonly pointerUp: (event: PointerEvent) => void
  readonly click: (event: MouseEvent) => void
  readonly keyDown: (event: KeyboardEvent) => void
  readonly repaint: () => void
  readonly blur: () => void
}

const ACTIVE_CAPTURE = { capture: true, passive: false }

function addListeners(listeners: PickerListeners) {
  document.addEventListener('pointermove', listeners.pointerMove, ACTIVE_CAPTURE)
  document.addEventListener('pointerdown', listeners.pointerDown, ACTIVE_CAPTURE)
  document.addEventListener('pointerup', listeners.pointerUp, ACTIVE_CAPTURE)
  document.addEventListener('pointercancel', listeners.pointerUp, ACTIVE_CAPTURE)
  document.addEventListener('click', listeners.click, ACTIVE_CAPTURE)
  document.addEventListener('keydown', listeners.keyDown, true)
  window.addEventListener('scroll', listeners.repaint, { capture: true, passive: true })
  window.addEventListener('resize', listeners.repaint, { passive: true })
  window.addEventListener('blur', listeners.blur)
}

function removeListeners(listeners: PickerListeners) {
  document.removeEventListener('pointermove', listeners.pointerMove, true)
  document.removeEventListener('pointerdown', listeners.pointerDown, true)
  document.removeEventListener('pointerup', listeners.pointerUp, true)
  document.removeEventListener('pointercancel', listeners.pointerUp, true)
  document.removeEventListener('click', listeners.click, true)
  document.removeEventListener('keydown', listeners.keyDown, true)
  window.removeEventListener('scroll', listeners.repaint, true)
  window.removeEventListener('resize', listeners.repaint)
  window.removeEventListener('blur', listeners.blur)
}

/** Re-measures the ink layer, the selection outlines and the editor after a scroll or resize. */
function repaint(session: PickerSession) {
  session.dom.svg.setAttribute('viewBox', viewportViewBox())
  for (const target of session.selected.values()) updateSelectedVisual(target)
  queueEditorLayout(session)
}

/** Removes the overlay and every trace of the picker from the page. Runs once. */
function tearDown(
  session: PickerSession,
  listeners: PickerListeners,
  state: BrowserPreviewElementPickerState,
) {
  if (session.tornDown) return
  session.tornDown = true
  removeListeners(listeners)
  if (session.layoutFrame !== null) window.cancelAnimationFrame(session.layoutFrame)
  for (const target of session.selected.values()) restoreTargetStyles(target)
  document.documentElement.removeAttribute(TOOL_ATTRIBUTE)
  session.dom.cursorStyle.remove()
  session.dom.host.remove()
  if (globalThis.__openwaggleBrowserPreviewElementPicker === state) {
    Reflect.deleteProperty(globalThis, '__openwaggleBrowserPreviewElementPicker')
  }
}

/** Resolves with the annotation and hides the overlay, leaving it for the screenshot. */
function submit(session: PickerSession, listeners: PickerListeners, resolve: ResolvePick) {
  if (session.settled || targetCount(session) === 0) return
  const payload = collectPickPayload(session)
  if (!payload) return
  session.settled = true
  removeListeners(listeners)
  const { toolbar, editor, hoverBox, marqueeBox } = session.dom
  toolbar.style.display = 'none'
  editor.style.display = 'none'
  hoverBox.style.display = 'none'
  marqueeBox.style.display = 'none'
  resolve(payload)
}

/** Builds the overlay, starts listening and registers the picker on the global object. */
function openElementPicker(resolve: ResolvePick) {
  const session = createPickerSession(createPickerDom())
  installStyleControls(session)
  installToolButtons(session)
  const cancel = () => {
    if (!session.settled) {
      session.settled = true
      resolve(null)
    }
    tearDown(session, listeners, state)
  }
  const listeners: PickerListeners = {
    pointerMove: (event) => handlePointerMove(session, event),
    pointerDown: (event) => handlePointerDown(session, event),
    pointerUp: (event) => handlePointerUp(session, event),
    click: (event) => handleClick(session, event),
    keyDown: (event) => handleKeyDown(session, event, cancel),
    repaint: () => repaint(session),
    blur: () => hideHover(session),
  }
  const state: BrowserPreviewElementPickerState = {
    cancel,
    completeCapture: () => tearDown(session, listeners, state),
  }
  installEditorEvents(session, { submit: () => submit(session, listeners, resolve), cancel })
  addListeners(listeners)
  globalThis.__openwaggleBrowserPreviewElementPicker = state
  refreshTool(session)
  updateStatus(session)
}

/**
 * Starts the element picker in this page, cancelling one already running. Resolves with the
 * annotation the user attaches, or null when the picker is cancelled.
 */
export function startBrowserPreviewElementPicker() {
  globalThis.__openwaggleBrowserPreviewElementPicker?.cancel()
  return new Promise<BrowserPreviewElementPickPayload | null>((resolve) => {
    openElementPicker(resolve)
  })
}
