import { SessionId } from '@shared/types/brand'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('host-lost-run-store')

/*
 * What the host-lost-run store keeps per Session, mirrored in `sessionStorage`: it lasts exactly
 * as long as the window and survives a reload of it. A new window starts empty, as a reopened app
 * does.
 */

/** When this window first saw each Session's Run working. */
export const WATCHED_SINCE_STORAGE_KEY = 'openwaggle:host-lost-run-watched-since'
/** The branch of each Session's Run lost with its Host whose card the person dismissed. */
export const DISMISSED_BRANCH_STORAGE_KEY = 'openwaggle:host-lost-run-dismissed-branch'

/** The map kept under `key`, with only the entries whose value `read` accepts. */
export function readSessionMap<V>(key: string, read: (value: unknown) => V | undefined) {
  const entries = new Map<SessionId, V>()
  try {
    const stored = window.sessionStorage.getItem(key)
    const parsed: unknown = stored === null ? null : JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return entries
    for (const [id, value] of Object.entries(parsed)) {
      const accepted = read(value)
      if (id.length > 0 && accepted !== undefined) entries.set(SessionId(id), accepted)
    }
  } catch (error) {
    logger.warn('Could not read what this window kept about Runs lost with their Host', {
      key,
      error: String(error),
    })
  }
  return entries
}

export function persistSessionMap(key: string, entries: ReadonlyMap<SessionId, unknown>) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(Object.fromEntries(entries)))
  } catch (error) {
    logger.warn('Could not keep what this window knows about Runs lost with their Host', {
      key,
      error: String(error),
    })
  }
}

export function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}
