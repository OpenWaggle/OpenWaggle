import type {
  BrowserPreviewAnnotationPoint,
  BrowserPreviewAnnotationRect,
  BrowserPreviewAnnotationRegionTarget,
  BrowserPreviewAnnotationStyleChange,
} from '@shared/types/browser-preview-controls'

export type PickerTool = 'select' | 'marquee' | 'draw' | 'erase'

/** The inline style a property had before the style editor first changed it. */
export interface BaselineStyle {
  readonly value: string
  readonly priority: string
}

export interface SelectedTarget {
  readonly id: string
  readonly element: Element
  readonly outline: HTMLDivElement
  readonly label: HTMLDivElement
  readonly baselineStyles: Map<string, BaselineStyle>
}

/** A drawing; its points and bounds grow while the pointer moves. */
export interface PickerStroke {
  readonly id: string
  readonly color: string
  readonly width: number
  readonly points: BrowserPreviewAnnotationPoint[]
  bounds: BrowserPreviewAnnotationRect
}

export interface ActiveStroke {
  readonly target: PickerStroke
  readonly path: SVGPathElement
}

export interface EditorPosition {
  readonly left: number
  readonly top: number
}

export interface EditorDrag {
  readonly pointerId: number
  readonly offsetX: number
  readonly offsetY: number
}

/** The overlay's nodes. Everything but `host` and `cursorStyle` sits in a closed shadow root. */
export interface PickerDom {
  readonly host: HTMLDivElement
  readonly cursorStyle: HTMLStyleElement
  readonly root: HTMLDivElement
  readonly hoverBox: HTMLDivElement
  readonly marqueeBox: HTMLDivElement
  readonly svg: SVGSVGElement
  readonly toolbar: HTMLDivElement
  readonly drawOptions: HTMLDivElement
  readonly drawColorInput: HTMLInputElement
  readonly drawWidthInput: HTMLInputElement
  readonly toolbarSeparator: HTMLSpanElement
  readonly status: HTMLSpanElement
  readonly cancelButton: HTMLButtonElement
  readonly editor: HTMLDivElement
  readonly expandButton: HTMLButtonElement
  readonly comment: HTMLTextAreaElement
  readonly dragHandle: HTMLButtonElement
  readonly attachButton: HTMLButtonElement
  readonly stylePanel: HTMLDivElement
}

/** Everything one picker run shares between its modules. */
export interface PickerSession {
  readonly dom: PickerDom
  readonly selected: Map<Element, SelectedTarget>
  readonly regions: BrowserPreviewAnnotationRegionTarget[]
  readonly strokes: PickerStroke[]
  readonly styleChanges: Map<string, BrowserPreviewAnnotationStyleChange>
  readonly targetNodes: Map<string, Element>
  readonly toolButtons: Map<PickerTool, HTMLButtonElement>
  settled: boolean
  tornDown: boolean
  idSequence: number
  tool: PickerTool
  dragStart: BrowserPreviewAnnotationPoint | null
  activeStroke: ActiveStroke | null
  editorExpanded: boolean
  editorPosition: EditorPosition | null
  editorDrag: EditorDrag | null
  layoutFrame: number | null
  editorWasShown: boolean
  drawColor: string
  drawWidth: number
  /** Fills the style editor from the first selected element; set once the controls exist. */
  syncStyleControls: () => void
}
