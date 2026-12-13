import type { Event, WebContents, WebContentsDidStartNavigationEventParams } from 'electron'
import { isTrustedRendererDocument } from '../../../renderer-document-trust'

/**
 * How long a reloaded page has, after it finishes loading, to claim its owners again. Its leases
 * start empty, so the Sessions it shows (and the ones it keeps for a Run or Browser tabs) register
 * again as they mount; an owner nobody claims has no page left to release it.
 */
export const RELOAD_CLAIM_GRACE_MS = 30_000

/** A renderer page holding owners, and the one set of listeners that ends them all with it. */
export interface OwnerPage {
  readonly ownerKeys: Set<string>
  /** The page registered this owner (again): a reload no longer puts it at risk. */
  claim: (ownerKey: string) => void
  /** Removes every listener and timer. Each removal is attempted even if an earlier one throws. */
  dispose: () => void
}

interface OwnerPageWindow {
  once: (event: 'closed', listener: () => void) => unknown
  removeListener: (event: 'closed', listener: () => void) => unknown
}

function attempt(action: () => void) {
  try {
    action()
  } catch {
    // Continue releasing pending requests after an Electron listener race.
  }
}

/**
 * One set of listeners per page, whatever number of owners it holds: a main window holds every
 * Session it keeps for a Run, tabs, or a pop-out, and four listeners each passed Node's limit of
 * ten per event.
 *
 * A trusted reload keeps the page's owners, so an owner the reloaded page claims again keeps its
 * preview and any open waiting on it. The owners it does not claim within the grace period go
 * with `unregister`, as does everything when the page ends or leaves the trusted app.
 */
export function watchOwnerPage(
  sender: WebContents,
  window: OwnerPageWindow,
  unregister: (ownerKey: string) => void,
) {
  const ownerKeys = new Set<string>()
  const unclaimed = new Set<string>()
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  const stopGrace = () => {
    if (graceTimer !== undefined) clearTimeout(graceTimer)
    graceTimer = undefined
  }
  const unregisterAll = () => {
    stopGrace()
    for (const ownerKey of [...ownerKeys]) unregister(ownerKey)
  }
  const onNavigation = (details: Event<WebContentsDidStartNavigationEventParams>) => {
    if (!details.isMainFrame || details.isSameDocument) return
    if (!isTrustedRendererDocument(details.url)) {
      unregisterAll()
      return
    }
    stopGrace()
    for (const ownerKey of ownerKeys) unclaimed.add(ownerKey)
  }
  const onLoaded = () => {
    if (unclaimed.size === 0 || graceTimer !== undefined) return
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      const dropped = [...unclaimed]
      unclaimed.clear()
      for (const ownerKey of dropped) unregister(ownerKey)
    }, RELOAD_CLAIM_GRACE_MS)
  }
  sender.once('destroyed', unregisterAll)
  sender.once('render-process-gone', unregisterAll)
  sender.on('did-start-navigation', onNavigation)
  sender.on('did-finish-load', onLoaded)
  window.once('closed', unregisterAll)
  const removeListeners = [
    () => sender.removeListener('destroyed', unregisterAll),
    () => sender.removeListener('render-process-gone', unregisterAll),
    () => sender.removeListener('did-start-navigation', onNavigation),
    () => sender.removeListener('did-finish-load', onLoaded),
    () => window.removeListener('closed', unregisterAll),
  ]
  return {
    ownerKeys,
    claim: (ownerKey: string) => {
      unclaimed.delete(ownerKey)
    },
    dispose: () => {
      stopGrace()
      for (const removeListener of removeListeners) attempt(removeListener)
    },
  } satisfies OwnerPage
}
