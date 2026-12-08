import { type TerminalKey, terminalKeyOf } from '@shared/types/terminal'
import { rendererSurfaces } from '../desktop-shell/renderer-surfaces'
import {
  GuiMachineConnectionLostError,
  GuiMachineConnectionUnavailableError,
} from '../session-host/gui-machine-request'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'

interface TerminalPane {
  readonly ownerKey: string
  readonly terminalId: string
}

/** A pane, and whether a stopping Host refused its open last (`host_draining`). */
interface RememberedPane extends TerminalPane {
  readonly refusal: 'host_draining' | null
}

/**
 * The window pages that watch terminals, and the panes each page watches. A page is one load of
 * one WebContents (`<id>.<load>`): a reload starts a new page, so the Session Host never confuses
 * the page that left with the one that came (ADR 0079).
 */
const pageLoads = new Map<number, number>()
const registeredSenders = new WeakSet<object>()
const panesByPage = new Map<string, Map<TerminalKey, RememberedPane>>()

export function pageSurfaceOf(surfaceId: number) {
  return `${String(surfaceId)}.${String(pageLoads.get(surfaceId) ?? 0)}`
}

/** The live surface of a page, or null when the page reloaded, crashed or closed. */
export function surfaceOfPage(pageSurface: string) {
  const [id, load] = pageSurface.split('.').map(Number)
  if (id === undefined || load === undefined || (pageLoads.get(id) ?? 0) !== load) return null
  const surface = rendererSurfaces.fromId(id)
  return surface === null || surface.isDestroyed() ? null : surface
}

/**
 * Reload, crash and close each end a page, and `onPageEnded` gets the page that ended; a reload
 * also starts the next one. Registered once per sender.
 */
export function watchTerminalPageLifecycle(
  sender: object,
  onPageEnded: (pageSurface: string) => void,
) {
  if (registeredSenders.has(sender)) return
  const on = 'on' in sender ? sender.on : undefined
  const surfaceId = 'id' in sender ? sender.id : undefined
  if (typeof on !== 'function' || typeof surfaceId !== 'number') return
  registeredSenders.add(sender)
  const endPage = (next: 'reload' | 'closed') => {
    const ended = pageSurfaceOf(surfaceId)
    panesByPage.delete(ended)
    if (next === 'closed') pageLoads.delete(surfaceId)
    else pageLoads.set(surfaceId, (pageLoads.get(surfaceId) ?? 0) + 1)
    onPageEnded(ended)
  }
  // Only a main-frame document load replaces the page: `did-navigate`, which the RendererSurface
  // port declares. `did-start-loading` also fires when an iframe of the page loads, such as an
  // extension view or a file preview, and the page and its terminals stay then; ending it there
  // detached every pane of the window from its terminal.
  Reflect.apply(on, sender, ['did-navigate', () => endPage('reload')])
  Reflect.apply(on, sender, ['render-process-gone', () => endPage('reload')])
  Reflect.apply(on, sender, ['destroyed', () => endPage('closed')])
}

export function rememberPane(pageSurface: string, pane: TerminalPane) {
  const panes = panesByPage.get(pageSurface) ?? new Map<TerminalKey, RememberedPane>()
  const key = terminalKeyOf(pane.ownerKey, pane.terminalId)
  const { ownerKey, terminalId } = pane
  panes.set(key, { ownerKey, terminalId, refusal: panes.get(key)?.refusal ?? null })
  panesByPage.set(pageSurface, panes)
}

/**
 * Records how the Host answered a pane's failed open or restart. A stopping Host's refusal stays
 * until the pane is asked to open again after a reconnect, which may then start its shell. A call
 * that reached no Host changes nothing, nor does a failed restart (the pane shows it as a toast,
 * over the error it had); any other failed open replaces the refusal the pane showed.
 */
export function notePaneOpenFailure(
  channel: 'terminal:open' | 'terminal:restart',
  error: unknown,
  pageSurface: string,
  pane: TerminalPane,
) {
  const panes = panesByPage.get(pageSurface)
  const key = terminalKeyOf(pane.ownerKey, pane.terminalId)
  const remembered = panes?.get(key)
  if (panes === undefined || remembered === undefined) return
  if (error instanceof LocalSessionClientProtocolError && error.code === 'host_draining') {
    panes.set(key, { ...remembered, refusal: 'host_draining' })
    return
  }
  const reachedNoHost =
    error instanceof GuiMachineConnectionUnavailableError ||
    error instanceof GuiMachineConnectionLostError
  if (channel === 'terminal:restart' || reachedNoHost) return
  panes.set(key, { ...remembered, refusal: null })
}

export function forgetPane(pageSurface: string, pane: TerminalPane) {
  panesByPage.get(pageSurface)?.delete(terminalKeyOf(pane.ownerKey, pane.terminalId))
}

export function forgetPage(pageSurface: string) {
  panesByPage.delete(pageSurface)
}

/** Every pane of every page, forgotten: each opens its terminal again after a reconnect. */
export function takeAllPanes() {
  const pages = [...panesByPage].map(([pageSurface, panes]) => ({
    pageSurface,
    panes: [...panes.values()],
  }))
  panesByPage.clear()
  return pages
}
