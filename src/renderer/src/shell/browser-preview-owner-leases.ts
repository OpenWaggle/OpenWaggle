import { useBackgroundRunStore } from '@/features/chat/state'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  ensureBrowserPreviewOwnerRegistered,
  hasPendingBrowserPreviewOwnerWork,
  unregisterBrowserPreviewOwner,
} from './browser-preview-owner-runtime'
import { useUIStore } from './ui-store'
import { useWorkspacePanelStore } from './workspace-panel-store'

const logger = createRendererLogger('browser-preview-owner-leases')

/**
 * The owners this page holds, mirrored in `sessionStorage`: it lasts exactly as long as the window
 * and survives a reload of it. A reloaded page starts with no leases, while the main process keeps
 * its owners for a grace period (`browser-preview-owner-page.ts`), so the page reads what it held
 * and takes up again the ones whose Session still has a Run going or Browser tabs.
 */
const HELD_OWNERS_STORAGE_KEY = 'openwaggle:browser-preview-held-owners'
/**
 * How long a reloaded page waits for the Run state of the Sessions it held. The Host reports it a
 * moment after load; this is far longer than that, and a Session that never gets a Run or a tab
 * in that time is dropped for good. A claim after the main process has released the owner registers
 * it again.
 */
const RESTORE_WINDOW_MS = 60_000

const mountedOwners = new Map<string, number>()
const managedOwners = new Set<string>()
/** Held before the page reloaded, not taken up again yet. */
const restoredOwners = new Set<string>()
let lifecycle: Promise<void> = Promise.resolve()

function readHeldOwners() {
  try {
    const stored = window.sessionStorage.getItem(HELD_OWNERS_STORAGE_KEY)
    if (stored === null) return []
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
  } catch (error) {
    logger.warn('Could not read the browser preview owners held before the reload', {
      error: String(error),
    })
    return []
  }
}

function persistHeldOwners() {
  try {
    window.sessionStorage.setItem(
      HELD_OWNERS_STORAGE_KEY,
      JSON.stringify([...new Set([...managedOwners, ...restoredOwners])]),
    )
  } catch (error) {
    logger.warn('Could not keep the browser preview owners this page holds', {
      error: String(error),
    })
  }
}

function retainsOwner(ownerKey: string) {
  if (mountedOwners.has(ownerKey) || hasPendingBrowserPreviewOwnerWork(ownerKey)) return true
  if (useWorkspacePanelStore.getState().groups[ownerKey]?.browserTabs.length) return true
  for (const sessionId of useBackgroundRunStore.getState().activeRunIds) {
    if (sessionId === ownerKey) return true
  }
  return false
}

async function releaseIdleOwners() {
  for (const ownerKey of managedOwners) {
    if (retainsOwner(ownerKey)) continue
    await unregisterBrowserPreviewOwner(ownerKey)
    managedOwners.delete(ownerKey)
    persistHeldOwners()
  }
}

function enqueue(operation: () => Promise<void>) {
  const next = lifecycle.catch(() => undefined).then(operation)
  lifecycle = next.catch(() => undefined)
  return next
}

function reportReleaseFailure(error: unknown) {
  useUIStore
    .getState()
    .showToast(
      error instanceof Error ? error.message : 'Browser preview owner cleanup failed.',
      'error',
    )
}

function reportClaimFailure(error: unknown) {
  logger.warn('Could not take up a browser preview owner again after the reload', {
    error: String(error),
  })
}

/** An owner held before the reload whose Session still has a Run or Browser tabs is held again. */
function takeUpRestoredOwners() {
  for (const ownerKey of [...restoredOwners]) {
    if (!retainsOwner(ownerKey)) continue
    restoredOwners.delete(ownerKey)
    managedOwners.add(ownerKey)
    persistHeldOwners()
    void enqueue(() => ensureBrowserPreviewOwnerRegistered(ownerKey)).catch(reportClaimFailure)
  }
}

function hasReleasableOwner() {
  for (const ownerKey of managedOwners) {
    if (!retainsOwner(ownerKey)) return true
  }
  return false
}

let retentionWatchInstalled = false

/**
 * A Session left while its Run was active, or while it kept browser tabs, stays registered. Release
 * it as soon as that retention ends, not at the next navigation: while it is registered the Host
 * counts the Session as open in the app, so Hive cleanup keeps a finished Worker (issue #352).
 */
function watchRetentionEnd() {
  if (retentionWatchInstalled) return
  retentionWatchInstalled = true
  const releaseIfIdle = () => {
    takeUpRestoredOwners()
    if (hasReleasableOwner()) void enqueue(releaseIdleOwners).catch(reportReleaseFailure)
  }
  useBackgroundRunStore.subscribe((state, previous) => {
    if (state.activeRunIds !== previous.activeRunIds) releaseIfIdle()
  })
  useWorkspacePanelStore.subscribe((state, previous) => {
    if (state.groups !== previous.groups) releaseIfIdle()
  })
}

/** Navigation owns a lease; previews and agent runs retain it after navigation. */
export function acquireBrowserPreviewOwner(ownerKey: string) {
  if (ownerKey.length === 0) return { ready: Promise.resolve(), release: () => {} }
  watchRetentionEnd()
  mountedOwners.set(ownerKey, (mountedOwners.get(ownerKey) ?? 0) + 1)
  let released = false
  const ready = enqueue(async () => {
    // Release before registering, so a new Session does not hit the native cap
    // while its predecessor's unregister IPC is still in flight.
    await releaseIdleOwners()
    if (released) return
    managedOwners.add(ownerKey)
    restoredOwners.delete(ownerKey)
    persistHeldOwners()
    await ensureBrowserPreviewOwnerRegistered(ownerKey)
  })
  return {
    ready,
    release: () => {
      if (released) return
      released = true
      const count = (mountedOwners.get(ownerKey) ?? 1) - 1
      if (count === 0) mountedOwners.delete(ownerKey)
      else mountedOwners.set(ownerKey, count)
      void enqueue(releaseIdleOwners).catch(reportReleaseFailure)
    },
  }
}

/**
 * A reloaded main window takes up again the Browser preview owners it held before, for the Sessions
 * that still have a Run going or Browser tabs, and releases each when that stops, as it does for
 * any owner. It never registers a Session the page did not hold.
 */
export function restoreBrowserPreviewOwnerLeases() {
  for (const ownerKey of readHeldOwners()) restoredOwners.add(ownerKey)
  if (restoredOwners.size === 0) return
  watchRetentionEnd()
  takeUpRestoredOwners()
  setTimeout(() => {
    restoredOwners.clear()
    persistHeldOwners()
  }, RESTORE_WINDOW_MS)
}
