import type { BrowserPreviewElementStackFrame } from '@shared/types/browser-preview-controls'
import {
  MAX_COMPONENT,
  MAX_SOURCE,
  MAX_SOURCE_POSITION,
  MAX_STACK_FRAMES,
} from './element-picker-constants'
import { cleanText, textOf } from './element-picker-geometry'

const MAX_ATTRIBUTE_DEPTH = 8
const MAX_FIBER_DEPTH = 32
/** Stack text lines read per frame kept: some lines are not frames. */
const STACK_LINES_PER_FRAME = 2
const SOURCE_PATTERN = /^(?<file>.*?):(?<line>\d+)(?::(?<column>\d+))?$/u
const STACK_LINE_PATTERN =
  /^\s*at\s+(?:(?<name>.*?)\s+\()?(?<file>.+?):(?<line>\d+):(?<column>\d+)\)?\s*$/u

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

/** Reads a page-owned property the way `value.key` would; a primitive or nullish value has none. */
function readProperty(value: unknown, key: string) {
  if (!isObject(value) && typeof value !== 'function') return undefined
  const property: unknown = Reflect.get(value, key)
  return property
}

function sourcePosition(value: unknown) {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_SOURCE_POSITION
    ? Math.floor(value)
    : null
}

function sourceFrame(
  functionName: unknown,
  fileName: unknown,
  lineNumber: unknown,
  columnNumber: unknown,
) {
  return {
    functionName: cleanText(functionName, MAX_COMPONENT) || null,
    fileName: cleanText(fileName, MAX_SOURCE) || null,
    lineNumber: sourcePosition(lineNumber),
    columnNumber: sourcePosition(columnNumber),
  }
}

/** Parses `file:line[:column]`; any other non-empty text is a file name. */
function parseSource(value: unknown, functionName: string | null = null) {
  const text = cleanText(value, MAX_SOURCE)
  const groups = SOURCE_PATTERN.exec(text)?.groups
  if (!groups) return text ? sourceFrame(functionName, text, null, null) : null
  return sourceFrame(
    functionName,
    groups.file,
    Number(groups.line),
    groups.column ? Number(groups.column) : null,
  )
}

function parseStack(value: unknown) {
  const frames: BrowserPreviewElementStackFrame[] = []
  const lines = textOf(value)
    .split('\n')
    .slice(0, MAX_STACK_FRAMES * STACK_LINES_PER_FRAME)
  for (const line of lines) {
    const groups = STACK_LINE_PATTERN.exec(line)?.groups
    if (!groups) continue
    frames.push(sourceFrame(groups.name, groups.file, Number(groups.line), Number(groups.column)))
    if (frames.length >= MAX_STACK_FRAMES) break
  }
  return frames
}

/** The display name of a React component type (function, class, memo or forwardRef object). */
function namedType(value: unknown) {
  if (typeof value === 'function') {
    return (
      cleanText(readProperty(value, 'displayName') || readProperty(value, 'name'), MAX_COMPONENT) ||
      null
    )
  }
  if (!isObject(value)) return null
  const render = readProperty(value, 'render')
  const candidate =
    readProperty(value, 'displayName') ||
    readProperty(value, 'name') ||
    readProperty(render, 'displayName') ||
    readProperty(render, 'name')
  return cleanText(candidate, MAX_COMPONENT) || null
}

/** Component and source hints from `data-*` attributes on the element or its ancestors. */
function attributeAttribution(element: Element) {
  let current: Element | null = element
  for (let depth = 0; current instanceof Element && depth < MAX_ATTRIBUTE_DEPTH; depth += 1) {
    const componentName =
      cleanText(
        current.getAttribute('data-component') ||
          current.getAttribute('data-component-name') ||
          current.getAttribute('data-react-component'),
        MAX_COMPONENT,
      ) || null
    const fileName = cleanText(
      current.getAttribute('data-source-file') || current.getAttribute('data-file-name'),
      MAX_SOURCE,
    )
    const sourceValue = current.getAttribute('data-source') || current.getAttribute('data-loc')
    const lineNumber = Number(current.getAttribute('data-source-line'))
    const columnNumber = Number(current.getAttribute('data-source-column'))
    const source = fileName
      ? sourceFrame(componentName, fileName, lineNumber, columnNumber)
      : parseSource(sourceValue, componentName)
    if (componentName || source) return { componentName, source, stack: source ? [source] : [] }
    current = current.parentElement
  }
  return { componentName: null, source: null, stack: [] }
}

/** The frames one fiber contributes: its debug source, or else its parsed debug stack. */
function fiberFrames(fiber: object, name: string | null) {
  const debugSource = readProperty(fiber, '_debugSource')
  if (isObject(debugSource)) {
    return [
      sourceFrame(
        name,
        readProperty(debugSource, 'fileName'),
        readProperty(debugSource, 'lineNumber'),
        readProperty(debugSource, 'columnNumber'),
      ),
    ]
  }
  const debugStack = readProperty(fiber, '_debugStack')
  const stackText = debugStack ? readProperty(debugStack, 'stack') : undefined
  return stackText ? parseStack(stackText) : []
}

/** Walks a React fiber's owners, collecting the nearest component name and source frames. */
function walkFibers(start: unknown) {
  let fiber = start
  const stack: BrowserPreviewElementStackFrame[] = []
  let componentName: string | null = null
  const seen = new Set<object>()
  for (let depth = 0; isObject(fiber) && depth < MAX_FIBER_DEPTH; depth += 1) {
    if (seen.has(fiber)) break
    seen.add(fiber)
    const name =
      namedType(readProperty(fiber, 'elementType')) || namedType(readProperty(fiber, 'type'))
    if (name && !componentName) componentName = name
    stack.push(...fiberFrames(fiber, name))
    if (stack.length >= MAX_STACK_FRAMES) break
    fiber = readProperty(fiber, '_debugOwner') || readProperty(fiber, 'return')
  }
  return { componentName, stack }
}

function sameFrame(left: BrowserPreviewElementStackFrame, right: BrowserPreviewElementStackFrame) {
  return (
    left.fileName === right.fileName &&
    left.lineNumber === right.lineNumber &&
    left.columnNumber === right.columnNumber &&
    left.functionName === right.functionName
  )
}

function reactAttribution(element: Element) {
  try {
    const property = Object.getOwnPropertyNames(element).find(
      (name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'),
    )
    if (!property) return null
    const { componentName, stack } = walkFibers(readProperty(element, property))
    const boundedStack = stack
      .filter((frame) => frame.fileName || frame.functionName)
      .filter(
        (frame, index, frames) =>
          index === frames.findIndex((candidate) => sameFrame(candidate, frame)),
      )
      .slice(0, MAX_STACK_FRAMES)
    if (!componentName && boundedStack.length === 0) return null
    return { componentName, source: boundedStack[0] ?? null, stack: boundedStack }
  } catch {
    return null
  }
}

/** The React component and source location an element came from, when the page exposes them. */
export function attributionFor(element: Element) {
  return reactAttribution(element) || attributeAttribution(element)
}
