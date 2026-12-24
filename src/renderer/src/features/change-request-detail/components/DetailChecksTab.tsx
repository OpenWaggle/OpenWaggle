import { useState } from 'react'
import {
  ChangeRequestChecksTab,
  type CheckLogSlot,
  type InspectorContext,
} from '@/features/change-request-inspector/components'
import { CheckLogViewer } from './CheckLogViewer'

/*
 * The detail's Checks tab: the inspector's checks, failed first, with each check's log opening
 * beside the list (under it in a narrow pane) where the host keeps logs. It loads in its own chunk
 * when the tab first shows.
 */
export function DetailChecksTab({
  url,
  context,
  logs,
}: {
  readonly url: string
  readonly context: InspectorContext
  /** The host keeps check logs OpenWaggle can read. */
  readonly logs: boolean
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const log: CheckLogSlot = {
    openId,
    onToggle: (check) => setOpenId(openId === check.id ? null : check.id),
    render: (check) => (
      <CheckLogViewer url={url} check={check} context={context} onClose={() => setOpenId(null)} />
    ),
  }
  if (logs) return <ChangeRequestChecksTab url={url} context={context} log={log} />
  // Without logs the list is all there is, and it scrolls in the tab.
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <ChangeRequestChecksTab url={url} context={context} />
    </div>
  )
}
