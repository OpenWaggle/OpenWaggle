import { type TerminalKey, terminalKeyOf } from '@shared/types/terminal'
import { rendererSurfaces } from '../desktop-shell/renderer-surfaces'

interface TerminalPane {
  readonly ownerKey: string
  readonly terminalId: string
}

/**
 * The window pages that watch terminals, and the panes each page watches. A page is one load of
 * one WebContents (`<id>.<load>`): a reload starts a new page, so the Session Host never confuses
 * the page that left with the one that came (ADR 0079).
 */
const pageLoads = new Map<number, number>()
const registeredSenders = new WeakSet<object>()
const panesByPage = new Map<string, Map<TerminalKey, TerminalPane>>()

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
  // Only a main-frame document load replaces the page: `did-navigate` (not part of the
  // RendererSurface port; WebContents emits it). `did-start-loading` also fires when an iframe of
  // the page loads, such as an extension view or a file preview, and the page and its terminals
  // stay then; ending it there detached every pane of the window from its terminal.
  Reflect.apply(on, sender, ['did-navigate', () => endPage('reload')])
  Reflect.apply(on, sender, ['render-process-gone', () => endPage('reload')])
  Reflect.apply(on, sender, ['destroyed', () => endPage('closed')])
}

export function rememberPane(pageSurface: string, pane: TerminalPane) {
  const panes = panesByPage.get(pageSurface) ?? new Map<TerminalKey, TerminalPane>()
  panes.set(terminalKeyOf(pane.ownerKey, pane.terminalId), pane)
  panesByPage.set(pageSurface, panes)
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
