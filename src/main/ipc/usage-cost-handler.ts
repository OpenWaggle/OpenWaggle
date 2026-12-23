import { hostHandle } from './typed-ipc'

/** Usage & Cost scans Pi session files on the Session Host's disk (ADR 0079). */
export function registerUsageCostHandlers() {
  hostHandle('usage-cost:get-view')
  hostHandle('usage-cost:get-sessions')
  hostHandle('usage-cost:get-layout')
}
