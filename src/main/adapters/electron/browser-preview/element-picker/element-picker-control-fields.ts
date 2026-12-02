import type { BrowserPreviewAnnotationStyleProperty } from '@shared/types/browser-preview-controls'
import { HEX_COLOR_PATTERN, MAX_SHORT_VALUE, MAX_STYLE_VALUE } from './element-picker-constants'
import { setStyleForSelected } from './element-picker-selection'
import type { PickerSession } from './element-picker-types'

/** A titled group of fields in the style panel. */
export function createSection(session: PickerSession) {
  const section = document.createElement('section')
  section.className = 'style-section'
  session.dom.stylePanel.append(section)
  return section
}

/** Adds a labelled row holding `control` to `section`. */
export function createField(labelText: string, control: HTMLElement, section: HTMLElement) {
  const row = document.createElement('label')
  row.className = 'field'
  const label = document.createElement('span')
  label.textContent = labelText
  control.setAttribute('aria-label', labelText)
  row.append(label, control)
  section.append(row)
}

export function createTextInput(maxLength = MAX_STYLE_VALUE) {
  const input = document.createElement('input')
  input.type = 'text'
  input.maxLength = maxLength
  return input
}

export function createNumberInput(min: number, max: number) {
  const input = document.createElement('input')
  input.type = 'number'
  input.min = String(min)
  input.max = String(max)
  return input
}

/** The input's number when it is finite and at least `minimum`, else null. */
export function inputNumber(input: HTMLInputElement, minimum: number) {
  const value = Number(input.value)
  return Number.isFinite(value) && value >= minimum ? value : null
}

export function createSelect(values: readonly string[]) {
  const select = document.createElement('select')
  for (const value of values) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    select.append(option)
  }
  return select
}

/** A colour swatch paired with a free-text value; either one edits `property`. */
export function createColorControl(
  session: PickerSession,
  labelText: string,
  property: BrowserPreviewAnnotationStyleProperty,
  section: HTMLElement,
) {
  const wrapper = document.createElement('div')
  wrapper.className = 'color-control'
  const color = document.createElement('input')
  color.type = 'color'
  color.setAttribute('aria-label', `${labelText} picker`)
  const text = createTextInput(MAX_SHORT_VALUE)
  text.setAttribute('aria-label', labelText)
  color.addEventListener('input', () => {
    text.value = color.value
    setStyleForSelected(session, property, color.value)
  })
  text.addEventListener('change', () => {
    setStyleForSelected(session, property, text.value)
    if (HEX_COLOR_PATTERN.test(text.value.trim())) color.value = text.value.trim()
  })
  wrapper.append(color, text)
  createField(labelText, wrapper, section)
  return { color, text }
}
