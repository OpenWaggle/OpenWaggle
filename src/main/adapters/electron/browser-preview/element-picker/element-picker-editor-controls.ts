import {
  createColorControl,
  createField,
  createNumberInput,
  createSection,
  createSelect,
  createTextInput,
  inputNumber,
} from './element-picker-control-fields'
import { MAX_SHORT_VALUE } from './element-picker-constants'
import { setStyleForSelected } from './element-picker-selection'
import type { PickerSession } from './element-picker-types'

const MAX_FONT_SIZE = 300
const MAX_RADIUS = 300
const MAX_BORDER_WIDTH = 100
const MAX_DIMENSION = 10_000
const FALLBACK_FONT_SIZE = 16
const FONT_FAMILIES = ['inherit', 'system-ui', 'sans-serif', 'serif', 'monospace']
const FONT_WEIGHTS = ['300', '400', '500', '600', '700', '800', '900']

/** Writes `value` in pixels to `property` on every selected element. */
function setPixels(session: PickerSession, property: 'font-size' | 'border-radius', value: number) {
  setStyleForSelected(session, property, `${String(value)}px`)
}

function createTypographySection(session: PickerSession) {
  const section = createSection(session)
  const fontFamily = createSelect(FONT_FAMILIES)
  fontFamily.addEventListener('change', () =>
    setStyleForSelected(session, 'font-family', fontFamily.value),
  )
  createField('Font', fontFamily, section)
  const fontSize = createNumberInput(1, MAX_FONT_SIZE)
  fontSize.addEventListener('input', () => {
    const value = inputNumber(fontSize, 1)
    if (value !== null) setPixels(session, 'font-size', value)
  })
  createField('Font size (px)', fontSize, section)
  const fontWeight = createSelect(FONT_WEIGHTS)
  fontWeight.addEventListener('change', () =>
    setStyleForSelected(session, 'font-weight', fontWeight.value),
  )
  createField('Font weight', fontWeight, section)
  const lineHeight = createTextInput(MAX_SHORT_VALUE)
  lineHeight.addEventListener('change', () =>
    setStyleForSelected(session, 'line-height', lineHeight.value),
  )
  createField('Line height', lineHeight, section)
  return { fontFamily, fontSize, fontWeight, lineHeight }
}

function createColorSection(session: PickerSession) {
  const section = createSection(session)
  const textColor = createColorControl(session, 'Text color', 'color', section)
  const backgroundColor = createColorControl(session, 'Background', 'background-color', section)
  const opacity = document.createElement('input')
  opacity.type = 'range'
  opacity.min = '0'
  opacity.max = '1'
  opacity.step = '0.05'
  opacity.value = '1'
  opacity.addEventListener('input', () => setStyleForSelected(session, 'opacity', opacity.value))
  createField('Opacity', opacity, section)
  return { textColor, backgroundColor, opacity }
}

function createBorderSection(session: PickerSession) {
  const section = createSection(session)
  const radius = createNumberInput(0, MAX_RADIUS)
  radius.addEventListener('input', () => {
    const value = inputNumber(radius, 0)
    if (value !== null) setPixels(session, 'border-radius', value)
  })
  createField('Radius (px)', radius, section)
  const borderColor = createColorControl(session, 'Border color', 'border-color', section)
  const borderWidth = createNumberInput(0, MAX_BORDER_WIDTH)
  borderWidth.addEventListener('input', () => {
    const value = inputNumber(borderWidth, 0)
    if (value === null) return
    setStyleForSelected(session, 'border-style', 'solid')
    setStyleForSelected(session, 'border-width', `${String(value)}px`)
  })
  createField('Border (px)', borderWidth, section)
  return { radius, borderColor, borderWidth }
}

/** Width and height, optionally locked to the first element's aspect ratio, then spacing. */
function createLayoutSection(session: PickerSession) {
  const section = createSection(session)
  const aspect = { locked: true, ratio: 1 }
  const width = createNumberInput(1, MAX_DIMENSION)
  const height = createNumberInput(1, MAX_DIMENSION)
  const aspectLock = document.createElement('button')
  const refreshAspectLock = () => {
    aspectLock.textContent = aspect.locked ? 'Aspect locked' : 'Aspect free'
    aspectLock.title = aspect.locked ? 'Unlock aspect ratio' : 'Lock aspect ratio'
    aspectLock.setAttribute('aria-label', aspectLock.title)
    aspectLock.setAttribute('aria-pressed', aspect.locked ? 'true' : 'false')
  }
  aspectLock.type = 'button'
  aspectLock.className = 'tool'
  aspectLock.addEventListener('click', () => {
    aspect.locked = !aspect.locked
    refreshAspectLock()
  })
  width.addEventListener('input', () => {
    const value = inputNumber(width, 1)
    if (value === null) return
    setStyleForSelected(session, 'width', `${String(value)}px`)
    if (!aspect.locked || aspect.ratio <= 0) return
    const pairedValue = Math.max(1, Math.round(value / aspect.ratio))
    height.value = String(pairedValue)
    setStyleForSelected(session, 'height', `${String(pairedValue)}px`)
  })
  height.addEventListener('input', () => {
    const value = inputNumber(height, 1)
    if (value === null) return
    setStyleForSelected(session, 'height', `${String(value)}px`)
    if (!aspect.locked || aspect.ratio <= 0) return
    const pairedValue = Math.max(1, Math.round(value * aspect.ratio))
    width.value = String(pairedValue)
    setStyleForSelected(session, 'width', `${String(pairedValue)}px`)
  })
  createField('Width (px)', width, section)
  createField('Height (px)', height, section)
  section.append(aspectLock)
  refreshAspectLock()
  const padding = createTextInput()
  padding.addEventListener('change', () => setStyleForSelected(session, 'padding', padding.value))
  createField('Padding', padding, section)
  const margin = createTextInput()
  margin.addEventListener('change', () => setStyleForSelected(session, 'margin', margin.value))
  createField('Margin', margin, section)
  const gap = createTextInput()
  gap.addEventListener('change', () => setStyleForSelected(session, 'gap', gap.value))
  createField('Gap', gap, section)
  return { aspect, width, height, padding, margin, gap }
}

function roundedPixels(value: string, minimum: number, fallback: number) {
  return String(Math.max(minimum, Math.round(Number.parseFloat(value) || fallback)))
}

/** Builds the style panel and lets the session fill it from the first selected element. */
export function installStyleControls(session: PickerSession) {
  const typography = createTypographySection(session)
  const colors = createColorSection(session)
  const borders = createBorderSection(session)
  const layout = createLayoutSection(session)
  session.syncStyleControls = () => {
    const first = session.selected.values().next().value
    if (!first) return
    const computed = getComputedStyle(first.element)
    const rect = first.element.getBoundingClientRect()
    layout.aspect.ratio = rect.height > 0 ? rect.width / rect.height : 1
    const knownFamily = Array.from(typography.fontFamily.options).some(
      (option) => option.value === computed.fontFamily,
    )
    typography.fontFamily.value = knownFamily ? computed.fontFamily : 'inherit'
    typography.fontSize.value = roundedPixels(computed.fontSize, 1, FALLBACK_FONT_SIZE)
    typography.fontWeight.value = /^\d+$/u.test(computed.fontWeight) ? computed.fontWeight : '400'
    typography.lineHeight.value = computed.lineHeight
    colors.textColor.text.value = computed.color
    colors.backgroundColor.text.value = computed.backgroundColor
    borders.borderColor.text.value = computed.borderColor
    colors.opacity.value = computed.opacity
    borders.radius.value = roundedPixels(computed.borderRadius, 0, 0)
    borders.borderWidth.value = roundedPixels(computed.borderWidth, 0, 0)
    layout.width.value = String(Math.max(1, Math.round(rect.width)))
    layout.height.value = String(Math.max(1, Math.round(rect.height)))
    layout.padding.value = computed.padding
    layout.margin.value = computed.margin
    layout.gap.value = computed.gap === 'normal' ? '0px' : computed.gap
  }
}
