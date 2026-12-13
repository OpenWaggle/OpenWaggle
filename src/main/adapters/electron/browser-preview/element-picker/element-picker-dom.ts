import {
  CHROME_Z_INDEX,
  CONTENT_Z_INDEX,
  DEFAULT_DRAW_COLOR,
  DEFAULT_STROKE_WIDTH,
  MAX_STROKE_WIDTH,
  MAX_TEXT,
  OVERLAY_ATTRIBUTE,
  SVG_NAMESPACE,
} from './element-picker-constants'
import {
  OVERLAY_CURSOR_STYLE,
  OVERLAY_HOST_STYLE,
  OVERLAY_SHADOW_STYLE,
} from './element-picker-styles'
import type { PickerDom } from './element-picker-types'

interface ButtonOptions {
  readonly className: string
  readonly text: string
  readonly title: string
  readonly ariaLabel?: string
}

export function createButton({ className, text, title, ariaLabel }: ButtonOptions) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.textContent = text
  button.title = title
  if (ariaLabel !== undefined) button.setAttribute('aria-label', ariaLabel)
  return button
}

/** A `.box` outline in the content layer, hidden until positioned. */
export function createContentBox() {
  const node = document.createElement('div')
  node.className = 'box'
  node.style.zIndex = String(CONTENT_Z_INDEX)
  return node
}

/** The `viewBox` matching the current viewport, so ink coordinates are viewport pixels. */
export function viewportViewBox() {
  return `0 0 ${String(Math.max(1, window.innerWidth))} ${String(Math.max(1, window.innerHeight))}`
}

function createInkLayer() {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg')
  svg.setAttribute('class', 'ink')
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '100%')
  svg.setAttribute('viewBox', viewportViewBox())
  svg.style.zIndex = String(CONTENT_Z_INDEX)
  return svg
}

function createDrawOptions() {
  const drawOptions = document.createElement('div')
  drawOptions.className = 'draw-options'
  const drawColorInput = document.createElement('input')
  drawColorInput.type = 'color'
  drawColorInput.value = DEFAULT_DRAW_COLOR
  drawColorInput.title = 'Drawing color'
  drawColorInput.setAttribute('aria-label', 'Drawing color')
  const drawWidthInput = document.createElement('input')
  drawWidthInput.type = 'range'
  drawWidthInput.min = '1'
  drawWidthInput.max = String(MAX_STROKE_WIDTH)
  drawWidthInput.value = String(DEFAULT_STROKE_WIDTH)
  drawWidthInput.title = 'Drawing width'
  drawWidthInput.setAttribute('aria-label', 'Drawing width')
  drawOptions.append(drawColorInput, drawWidthInput)
  return { drawOptions, drawColorInput, drawWidthInput }
}

/** The toolbar and its fixed parts; the tool buttons are added in front of them later. */
function createToolbar() {
  const toolbar = document.createElement('div')
  toolbar.className = 'toolbar'
  toolbar.style.zIndex = String(CHROME_Z_INDEX)
  toolbar.setAttribute('role', 'toolbar')
  toolbar.setAttribute('aria-label', 'Preview annotation tools')
  const toolbarSeparator = document.createElement('span')
  toolbarSeparator.className = 'toolbar-separator'
  const status = document.createElement('span')
  status.className = 'status'
  status.setAttribute('aria-live', 'polite')
  const cancelButton = createButton({
    className: 'icon',
    text: '×',
    title: 'Cancel annotation (Escape)',
    ariaLabel: 'Cancel annotation',
  })
  return { toolbar, ...createDrawOptions(), toolbarSeparator, status, cancelButton }
}

function createComment() {
  const comment = document.createElement('textarea')
  comment.maxLength = MAX_TEXT
  comment.rows = 1
  comment.placeholder = 'Describe the change…'
  comment.setAttribute('aria-label', 'Annotation comment')
  return comment
}

/** The floating editor: comment composer, hint and the (collapsed) style panel. */
function createEditor() {
  const editor = document.createElement('div')
  editor.className = 'editor'
  editor.style.zIndex = String(CHROME_Z_INDEX)
  editor.setAttribute(OVERLAY_ATTRIBUTE, '')
  editor.setAttribute('data-expanded', 'false')
  const composer = document.createElement('div')
  composer.className = 'composer'
  const expandButton = createButton({
    className: 'icon',
    text: '☷',
    title: 'Expand style editor',
    ariaLabel: 'Expand style editor',
  })
  expandButton.setAttribute('aria-expanded', 'false')
  const comment = createComment()
  const dragHandle = createButton({
    className: 'drag',
    text: '⠿',
    title: 'Drag annotation editor',
    ariaLabel: 'Drag annotation editor',
  })
  const attachButton = createButton({
    className: 'primary',
    text: 'Attach',
    title: 'Attach annotation and screenshot (Enter)',
  })
  composer.append(expandButton, comment, dragHandle, attachButton)
  const hint = document.createElement('p')
  hint.className = 'hint'
  hint.textContent = 'Shift-click adds elements. Enter attaches. Esc cancels.'
  const stylePanel = document.createElement('div')
  stylePanel.className = 'style-panel'
  stylePanel.setAttribute('data-has-elements', 'false')
  editor.append(composer, hint, stylePanel)
  return { editor, expandButton, comment, dragHandle, attachButton, stylePanel }
}

/**
 * Builds the overlay and adds it to the page: a host whose closed shadow root holds the content
 * layer, the toolbar and the editor, plus the page-level cursor style.
 */
export function createPickerDom() {
  const host = document.createElement('div')
  host.setAttribute(OVERLAY_ATTRIBUTE, '')
  host.style.cssText = OVERLAY_HOST_STYLE
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = OVERLAY_SHADOW_STYLE
  const root = document.createElement('div')
  root.className = 'root'
  root.setAttribute(OVERLAY_ATTRIBUTE, '')
  const hoverBox = createContentBox()
  const marqueeBox = createContentBox()
  const svg = createInkLayer()
  root.append(hoverBox, marqueeBox, svg)
  const toolbarParts = createToolbar()
  const editorParts = createEditor()
  root.append(toolbarParts.toolbar, editorParts.editor)
  shadow.append(style, root)
  document.documentElement.append(host)

  const cursorStyle = document.createElement('style')
  cursorStyle.setAttribute(OVERLAY_ATTRIBUTE, '')
  cursorStyle.textContent = OVERLAY_CURSOR_STYLE
  document.documentElement.append(cursorStyle)

  const dom: PickerDom = {
    host,
    cursorStyle,
    root,
    hoverBox,
    marqueeBox,
    svg,
    ...toolbarParts,
    ...editorParts,
  }
  return dom
}
