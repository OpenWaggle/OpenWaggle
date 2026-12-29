import { useState } from 'react'
import {
  type InspectorFocusRequest,
  inspectorFocusTab,
  settleInspectorFocus,
  useInspectorFocusStore,
} from '../model/inspector-focus'
import type { InspectorTab } from '../model/inspector-tab'

/** A place the inspector was asked to open at, while it shows that request for that Session. */
function usePendingFocus(sessionId: string | null, requestUrl: string | null) {
  const request = useInspectorFocusStore((state) => state.request)
  if (request === null || request.sessionId !== sessionId || request.url !== requestUrl) return null
  return request
}

/**
 * The inspector's tab for each request in each Session, kept while the panel stays mounted, so
 * switching requests and back returns to it, and another Session that links the same request keeps
 * its own. Asked to open at a check's log or an unresolved thread (`askInspectorFocus`), it shows
 * that tab until the tab body reaches the place, and `focus` says where.
 */
export function useInspectorTab(sessionId: string | null, requestUrl: string | null) {
  const [tabs, setTabs] = useState<ReadonlyMap<string, InspectorTab>>(() => new Map())
  const tabKey = JSON.stringify([sessionId, requestUrl])
  const pending = usePendingFocus(sessionId, requestUrl)
  const chooseTab = (tab: InspectorTab, spent: InspectorFocusRequest | null) => {
    setTabs(new Map([...tabs, [tabKey, tab]]))
    if (spent !== null) settleInspectorFocus(spent)
  }
  const focus =
    pending === null
      ? null
      : {
          request: pending,
          target: pending.target,
          settle: () => chooseTab(inspectorFocusTab(pending.target), pending),
        }
  const tab: InspectorTab =
    pending === null ? (tabs.get(tabKey) ?? 'overview') : inspectorFocusTab(pending.target)
  return { focus, tab, onTabChange: (next: InspectorTab) => chooseTab(next, pending) }
}
