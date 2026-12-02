import type { BrowserPreviewControllerState } from '@shared/types/browser-preview'

/**
 * Paints the agent's pointer inside the preview page, from the browser preview page preload, so the
 * indicator stays above the native WebContentsView. Coordinates stay page CSS pixels; Chromium
 * applies preview zoom and device-emulation scale exactly once. The overlay lives in a closed
 * shadow root the page cannot reach.
 */
const POINTER_ACTIVE_MS = 700
const OVERLAY_STYLES = [
  ':host{all:initial}',
  '.pointer{position:absolute;top:0;left:0;width:20px;height:20px;transition:transform 100ms ease-out,opacity 180ms ease-out;will-change:transform,opacity}',
  '.pointer svg{position:relative;width:20px;height:20px;overflow:visible;filter:drop-shadow(0 1px 2px rgb(0 0 0 / 45%))}',
  '.pulse{position:absolute;top:1px;left:1px;width:16px;height:16px;border-radius:50%;background:rgb(120 164 255 / 32%);animation:ow-browser-click 520ms ease-out both}',
  '@keyframes ow-browser-click{from{opacity:.9;transform:scale(.25)}to{opacity:0;transform:scale(2.25)}}',
  '@media (prefers-reduced-motion:reduce){.pointer{transition:none}.pulse{animation:none;opacity:.35}}',
].join('')
const POINTER_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3.5v15.4l4.1-4.1 2.8 6.1 3.1-1.5-2.8-5.8h5.9L5 3.5Z" fill="rgb(245 245 246)" stroke="rgb(74 113 206)" stroke-width="1.6" stroke-linejoin="round"/></svg>'

interface OverlayState {
  readonly host: HTMLElement
  readonly pointer: HTMLElement
  fadeTimer: ReturnType<typeof setTimeout> | null
}

let overlay: OverlayState | null = null

function overlayState(document: Document) {
  if (overlay?.host.isConnected) return overlay
  const host = document.createElement('div')
  host.setAttribute('data-openwaggle-browser-controller', '')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText =
    'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:layout style;'
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = OVERLAY_STYLES
  const pointer = document.createElement('div')
  pointer.className = 'pointer'
  pointer.style.opacity = '0'
  pointer.innerHTML = POINTER_SVG
  shadow.append(style, pointer)
  // A document with no root element yet takes the host on its body, as before.
  const parent: HTMLElement | null = document.documentElement
  ;(parent ?? document.body).append(host)
  overlay = { host, pointer, fadeTimer: null }
  return overlay
}

function showAgentPointer(
  state: OverlayState,
  controller: Extract<BrowserPreviewControllerState, { kind: 'agent' }>,
  pointer: NonNullable<Extract<BrowserPreviewControllerState, { kind: 'agent' }>['pointer']>,
) {
  const x = Number.isFinite(pointer.x) ? pointer.x : 0
  const y = Number.isFinite(pointer.y) ? pointer.y : 0
  state.pointer.style.transform = `translate3d(${String(x)}px,${String(y)}px,0)`
  state.pointer.style.opacity = '1'
  if (state.fadeTimer !== null) clearTimeout(state.fadeTimer)
  state.fadeTimer = setTimeout(() => {
    state.pointer.style.opacity = '.35'
  }, POINTER_ACTIVE_MS)
  if (controller.action === 'click') {
    state.pointer.querySelector('.pulse')?.remove()
    const pulse = state.pointer.ownerDocument.createElement('span')
    pulse.className = 'pulse'
    state.pointer.prepend(pulse)
  }
}

export function paintBrowserPreviewControllerOverlay(
  document: Document,
  controller: BrowserPreviewControllerState,
) {
  const state = overlayState(document)
  if (controller.kind === 'agent') {
    if (controller.pointer) showAgentPointer(state, controller, controller.pointer)
    return
  }
  if (state.pointer.style.opacity !== '0') state.pointer.style.opacity = '.18'
}
