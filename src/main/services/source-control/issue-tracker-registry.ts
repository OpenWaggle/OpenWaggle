import type { IssueTrackerId } from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'

/*
 * Extensible issue-tracker registry seam (issue #702, story 66).
 * Extensions (such as a Jira tracker) and tests register custom IssueTrackerDriver instances
 * here by open IssueTrackerId. Built-in trackers (GitHub, GitLab, TanStack Source) are wired
 * alongside these when the lazy issue-tracker service initializes.
 */

export type IssueTrackerRegistryEvent =
  | { readonly kind: 'register'; readonly driver: IssueTrackerDriver }
  | { readonly kind: 'unregister'; readonly id: IssueTrackerId }

type RegistryListener = (event: IssueTrackerRegistryEvent) => void

const registeredDrivers = new Map<IssueTrackerId, IssueTrackerDriver>()
const listeners = new Set<RegistryListener>()

export function registerIssueTrackerDriver(driver: IssueTrackerDriver) {
  registeredDrivers.set(driver.id, driver)
  for (const listener of [...listeners]) listener({ kind: 'register', driver })
}

export function unregisterIssueTrackerDriver(id: IssueTrackerId) {
  const removed = registeredDrivers.delete(id)
  if (removed) {
    for (const listener of [...listeners]) listener({ kind: 'unregister', id })
  }
  return removed
}

export function getIssueTrackerDriver(id: IssueTrackerId) {
  return registeredDrivers.get(id) ?? null
}

export function listIssueTrackerDrivers() {
  return [...registeredDrivers.values()]
}

export function onIssueTrackerDriverRegistryChange(listener: RegistryListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
