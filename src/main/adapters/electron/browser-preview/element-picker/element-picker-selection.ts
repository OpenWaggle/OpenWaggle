import type { BrowserPreviewAnnotationStyleProperty } from '@shared/types/browser-preview-controls'
import { CONTENT_Z_INDEX, MAX_ELEMENTS, MAX_STYLE_VALUE } from './element-picker-constants'
import { createContentBox } from './element-picker-dom'
import { describeElement, selectorFor } from './element-picker-element-context'
import { cleanText, elementRect, positionBox } from './element-picker-geometry'
import { updateStatus } from './element-picker-editor-layout'
import { nextId } from './element-picker-session'
import type { PickerSession, SelectedTarget } from './element-picker-types'

/** Keeps a selected element's label inside the viewport's top-left corner. */
const LABEL_MIN_OFFSET = 4
/** How far above its element a label sits. */
const LABEL_RISE = 23

/** A `.box` outline added on top of the overlay's other content. */
export function createTargetBox(session: PickerSession) {
  const node = createContentBox()
  session.dom.root.append(node)
  return node
}

function createTargetLabel(session: PickerSession) {
  const node = document.createElement('div')
  node.className = 'target-label'
  node.style.zIndex = String(CONTENT_Z_INDEX)
  session.dom.root.append(node)
  return node
}

/** Moves a selected element's outline and label to where the element is now. */
export function updateSelectedVisual(target: SelectedTarget) {
  if (!target.element.isConnected) {
    target.outline.style.display = 'none'
    target.label.style.display = 'none'
    return
  }
  const rect = elementRect(target.element)
  positionBox(target.outline, rect)
  target.label.textContent = describeElement(target.element)
  target.label.style.display = 'block'
  const labelX = Math.max(LABEL_MIN_OFFSET, rect.x)
  const labelY = Math.max(LABEL_MIN_OFFSET, rect.y - LABEL_RISE)
  target.label.style.transform = `translate(${String(labelX)}px,${String(labelY)}px)`
}

/** Puts back the inline styles the style editor changed on a target. */
export function restoreTargetStyles(target: SelectedTarget) {
  const { element } = target
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return
  for (const [property, baseline] of target.baselineStyles) {
    if (baseline.value) element.style.setProperty(property, baseline.value, baseline.priority)
    else element.style.removeProperty(property)
  }
}

export function removeSelected(session: PickerSession, target: SelectedTarget) {
  restoreTargetStyles(target)
  session.selected.delete(target.element)
  target.outline.remove()
  target.label.remove()
  for (const [key, change] of session.styleChanges) {
    if (change.targetId === target.id) session.styleChanges.delete(key)
  }
  updateStatus(session)
}

/** Selects an element; false when the element limit stops it. */
export function addSelected(session: PickerSession, element: Element) {
  if (session.selected.has(element)) return true
  if (session.selected.size >= MAX_ELEMENTS) {
    updateStatus(session, '20 element limit')
    return false
  }
  const target: SelectedTarget = {
    id: nextId(session, 'element'),
    element,
    outline: createTargetBox(session),
    label: createTargetLabel(session),
    baselineStyles: new Map(),
  }
  session.selected.set(element, target)
  updateSelectedVisual(target)
  updateStatus(session)
  session.syncStyleControls()
  return true
}

/** Deselects a selected element; otherwise selects it, alone unless `additive`. */
export function toggleSelected(session: PickerSession, element: Element, additive: boolean) {
  const existing = session.selected.get(element)
  if (existing) {
    removeSelected(session, existing)
    return
  }
  if (!additive) {
    for (const target of Array.from(session.selected.values())) removeSelected(session, target)
  }
  addSelected(session, element)
}

function applyStyle(
  session: PickerSession,
  target: SelectedTarget,
  property: BrowserPreviewAnnotationStyleProperty,
  value: string,
) {
  const { element } = target
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return
  if (!target.baselineStyles.has(property)) {
    target.baselineStyles.set(property, {
      value: element.style.getPropertyValue(property),
      priority: element.style.getPropertyPriority(property),
    })
  }
  const key = `${target.id}:${property}`
  const existingChange = session.styleChanges.get(key)
  const previousValue = existingChange
    ? existingChange.previousValue
    : getComputedStyle(element).getPropertyValue(property).trim()
  element.style.setProperty(property, value, 'important')
  const applied = element.style.getPropertyValue(property).trim()
  if (!applied) return
  session.styleChanges.set(key, {
    targetId: target.id,
    selector: selectorFor(element),
    property,
    previousValue: cleanText(previousValue, MAX_STYLE_VALUE),
    value: cleanText(applied, MAX_STYLE_VALUE),
  })
  updateSelectedVisual(target)
}

/** Applies one style editor value to every selected element and records the change. */
export function setStyleForSelected(
  session: PickerSession,
  property: BrowserPreviewAnnotationStyleProperty,
  rawValue: string,
) {
  const value = cleanText(rawValue, MAX_STYLE_VALUE)
  if (!value) return
  for (const target of session.selected.values()) applyStyle(session, target, property, value)
  updateStatus(session)
}
