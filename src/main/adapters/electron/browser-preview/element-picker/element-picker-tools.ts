import type {
  BrowserPreviewAnnotationPoint,
  BrowserPreviewAnnotationRect,
} from '@shared/types/browser-preview-controls'
import { MAX_REGIONS, TOOL_ATTRIBUTE } from './element-picker-constants'
import { createButton } from './element-picker-dom'
import { updateStatus } from './element-picker-editor-layout'
import { boundedRect, elementRect, pointInRect, positionBox } from './element-picker-geometry'
import { createTargetBox, removeSelected } from './element-picker-selection'
import { nextId } from './element-picker-session'
import { REGION_BACKGROUND } from './element-picker-styles'
import type { PickerSession, PickerTool } from './element-picker-types'

interface ToolDefinition {
  readonly tool: PickerTool
  readonly label: string
  readonly title: string
}

const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  { tool: 'select', label: 'Select', title: 'Select elements (V)' },
  { tool: 'marquee', label: 'Region', title: 'Select a region or mark an empty area (R)' },
  { tool: 'draw', label: 'Draw', title: 'Draw freehand (D)' },
  { tool: 'erase', label: 'Erase', title: 'Remove a target (E)' },
]

/** Shows the active tool in the toolbar and on the page, hiding the other tools' previews. */
export function refreshTool(session: PickerSession) {
  const { drawOptions, hoverBox, marqueeBox } = session.dom
  for (const [candidate, button] of session.toolButtons) {
    button.setAttribute('aria-pressed', candidate === session.tool ? 'true' : 'false')
  }
  drawOptions.setAttribute('data-visible', session.tool === 'draw' ? 'true' : 'false')
  if (session.tool !== 'select') hoverBox.style.display = 'none'
  if (session.tool !== 'marquee') marqueeBox.style.display = 'none'
  document.documentElement.setAttribute(TOOL_ATTRIBUTE, session.tool)
}

export function selectTool(session: PickerSession, tool: PickerTool) {
  session.tool = tool
  refreshTool(session)
}

/** Fills the toolbar: one button per tool, then drawing options, status and cancel. */
export function installToolButtons(session: PickerSession) {
  const { toolbar, drawOptions, toolbarSeparator, status, cancelButton } = session.dom
  for (const { tool, label, title } of TOOL_DEFINITIONS) {
    const button = createButton({ className: 'tool', text: label, title, ariaLabel: title })
    button.addEventListener('click', () => selectTool(session, tool))
    session.toolButtons.set(tool, button)
    toolbar.append(button)
  }
  toolbar.append(drawOptions, toolbarSeparator, status, cancelButton)
}

/** Removes the drawn node of a region or stroke. */
export function removeTargetNode(session: PickerSession, id: string) {
  session.targetNodes.get(id)?.remove()
  session.targetNodes.delete(id)
}

/** Removes the last item of `items` whose rectangle holds `point`; true when one was removed. */
function removeLastAt<T extends { readonly id: string }>(
  session: PickerSession,
  items: T[],
  rectOf: (item: T) => BrowserPreviewAnnotationRect,
  point: BrowserPreviewAnnotationPoint,
) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (!item || !pointInRect(point, rectOf(item))) continue
    items.splice(index, 1)
    removeTargetNode(session, item.id)
    updateStatus(session)
    return true
  }
  return false
}

/** The eraser: removes the topmost element, then region, then drawing under the point. */
export function removeTargetAtPoint(session: PickerSession, point: BrowserPreviewAnnotationPoint) {
  const selectedTargets = Array.from(session.selected.values())
  for (let index = selectedTargets.length - 1; index >= 0; index -= 1) {
    const target = selectedTargets[index]
    if (target && pointInRect(point, elementRect(target.element))) {
      removeSelected(session, target)
      return true
    }
  }
  return (
    removeLastAt(session, session.regions, (region) => region.rect, point) ||
    removeLastAt(session, session.strokes, (stroke) => stroke.bounds, point)
  )
}

/** Marks an empty area as a region target. */
export function addRegion(session: PickerSession, rect: BrowserPreviewAnnotationRect) {
  if (session.regions.length >= MAX_REGIONS) {
    updateStatus(session, '20 region limit')
    return
  }
  const region = { id: nextId(session, 'region'), rect: boundedRect(rect) }
  session.regions.push(region)
  const node = createTargetBox(session)
  node.style.background = REGION_BACKGROUND
  node.setAttribute('data-region-id', region.id)
  positionBox(node, region.rect)
  session.targetNodes.set(region.id, node)
}
