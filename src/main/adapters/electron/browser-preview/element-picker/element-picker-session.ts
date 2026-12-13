import { DEFAULT_DRAW_COLOR, DEFAULT_STROKE_WIDTH } from './element-picker-constants'
import type { PickerDom, PickerSession } from './element-picker-types'

const ID_RADIX = 36

export function createPickerSession(dom: PickerDom) {
  const session: PickerSession = {
    dom,
    selected: new Map(),
    regions: [],
    strokes: [],
    styleChanges: new Map(),
    targetNodes: new Map(),
    toolButtons: new Map(),
    settled: false,
    tornDown: false,
    idSequence: 0,
    tool: 'select',
    dragStart: null,
    activeStroke: null,
    editorExpanded: false,
    editorPosition: null,
    editorDrag: null,
    layoutFrame: null,
    editorWasShown: false,
    drawColor: DEFAULT_DRAW_COLOR,
    drawWidth: DEFAULT_STROKE_WIDTH,
    syncStyleControls: () => undefined,
  }
  return session
}

/** A target id unique within this picker run, such as `element_1`. */
export function nextId(session: PickerSession, prefix: string) {
  session.idSequence += 1
  return `${prefix}_${session.idSequence.toString(ID_RADIX)}`
}

/** How many elements, regions and drawings the annotation has. */
export function targetCount(session: PickerSession) {
  return session.selected.size + session.regions.length + session.strokes.length
}

/** Whether an event came from inside the overlay rather than the page. */
export function isOverlayEvent(session: PickerSession, event: Event) {
  return event.composedPath().includes(session.dom.host)
}
