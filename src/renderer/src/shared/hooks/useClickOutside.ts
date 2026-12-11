import type { RefObject } from 'react'
import { useEffect, useEffectEvent } from 'react'

/**
 * An open menu or popover. Layers are kept in the order they opened, so one opened from inside
 * another (a submenu, a picker in a menu) comes after it even when it renders elsewhere.
 */
interface OutsideClickLayer {
  readonly ref: RefObject<HTMLElement | null>
  readonly close: () => void
}

const layers: OutsideClickLayer[] = []

/**
 * A press outside every open layer only closes them: the rest of that press (its mouse events, its
 * click, a right click's context menu) reaches nothing, as a native menu behaves. Without this the
 * click went on to the control under the pointer: with touch, a tap that just missed a menu item
 * continued the reply next to it.
 */
let swallowingPress = false
/** The swallowed press began with a pointerdown, so its mousedown is still to come. */
let mouseDownToCome = false

/**
 * Events of a press that closed a layer, up to the next press or key. A pointer event is only
 * stopped: its default is scrolling. The press stays swallowed past its click, as a right click's
 * context menu may come after its `auxclick`.
 */
const PRESS_EVENTS = ['pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick'] as const

/** The modal dialog a node is in, the dialog itself included: a press on its backdrop targets it. */
function modalDialogAround(node: Node) {
  const start = node instanceof Element ? node : node.parentElement
  for (let element = start; element !== null; element = element.parentElement) {
    if (element instanceof HTMLDialogElement && element.matches(':modal')) return element
  }
  return null
}

function swallow(event: Event) {
  event.stopImmediatePropagation()
  if (event.type !== 'pointerdown' && event.type !== 'pointerup') event.preventDefault()
}

/**
 * The layers a press can close: those it is not inside, after the last one it is inside. A press in
 * a modal dialog opened over a layer (the command palette over a menu) is not outside that layer:
 * the layer is under the dialog, out of reach.
 */
function layersClosedBy(target: Node) {
  const scope = modalDialogAround(target)
  const reachable = layers.filter((layer) => {
    const element = layer.ref.current
    return element !== null && modalDialogAround(element) === scope
  })
  let inside = -1
  reachable.forEach((layer, index) => {
    if (layer.ref.current?.contains(target)) inside = index
  })
  return { closing: reachable.slice(inside + 1), outsideAll: inside === -1 }
}

function onPress(event: Event) {
  if (mouseDownToCome && event.type === 'mousedown') {
    // The mouse event of the press whose pointerdown already closed the layers.
    mouseDownToCome = false
    swallow(event)
    return
  }
  swallowingPress = false
  mouseDownToCome = false
  if (!(event.target instanceof Node)) return
  const { closing, outsideAll } = layersClosedBy(event.target)
  if (closing.length === 0) return
  if (outsideAll) {
    swallowingPress = true
    mouseDownToCome = event.type === 'pointerdown'
    swallow(event)
  }
  for (const layer of closing.reverse()) layer.close()
}

function onPressEvent(event: Event) {
  if (!swallowingPress) return
  // A click with no pointer behind it (Enter on a button, `element.click()`) is not this press's.
  if (event instanceof MouseEvent && event.type === 'click' && event.detail === 0) return
  swallow(event)
}

function onContextMenu(event: Event) {
  if (swallowingPress) swallow(event)
}

function endPress() {
  swallowingPress = false
  mouseDownToCome = false
}

let listening = false

/** Capture listeners on the window run before React's, which listen on the root. */
function listen() {
  if (listening) return
  listening = true
  window.addEventListener('pointerdown', onPress, true)
  window.addEventListener('mousedown', onPress, true)
  for (const type of PRESS_EVENTS) {
    if (type !== 'mousedown') window.addEventListener(type, onPressEvent, true)
  }
  window.addEventListener('contextmenu', onContextMenu, true)
  // A key ends the press: a context menu it opens is not the press's. The next press ends it too.
  window.addEventListener('keydown', endPress, true)
}

/**
 * Calls `onClose` when a press starts outside the referenced element, and keeps that press from
 * reaching anything (see `swallowingPress`). Mouse, touch and pen alike; wheel scrolling, keys and a
 * press inside the element are left alone. Focus stays where it was, as Escape leaves it, and the
 * layer's own close decides where it goes (a menu returns it to its trigger).
 * No-ops when the ref is null or the element is not mounted.
 *
 * For a menu or popover the user opened. A selection's toolbar (the transcript's, the terminal's)
 * is not one and does not use this: a press elsewhere is how a selection ends, so that press has to
 * reach the page. Nor is a list that typing opens, the composer's `@` list and slash menu: a press
 * on Send or in the editor closes it and still acts (`usePressElsewhereCloses`).
 */
export function useClickOutside(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  enabled = true,
) {
  const close = useEffectEvent(onClose)

  useEffect(() => {
    if (!enabled) return
    listen()
    const layer: OutsideClickLayer = { ref, close: () => close() }
    layers.push(layer)
    return () => {
      const index = layers.indexOf(layer)
      if (index !== -1) layers.splice(index, 1)
    }
  }, [ref, enabled])
}
