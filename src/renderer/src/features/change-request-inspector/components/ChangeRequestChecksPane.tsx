import { lazy, Suspense, useState } from 'react'
import { ChangeRequestChecksTab } from './ChangeRequestChecksTab'
import type { CheckLogSlot } from './ChangeRequestCheckRow'
import { type InspectorContext, TabReading } from './inspector-links'

/*
 * The log viewer loads with the first log opened. Loaded with the tab, its copy button split a
 * module out of the chat surface's chunks (renderer.chat-surface.bytes).
 */
const CheckLogViewer = lazy(() =>
  import('./CheckLogViewer').then((module) => ({ default: module.CheckLogViewer })),
)

/**
 * The checks, failed first, with each check's log opening beside the list (under it in a narrow
 * pane) where the host keeps logs. The Pull requests page's detail and the inspector both show it.
 */
export function ChangeRequestChecksPane({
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
      <Suspense fallback={<TabReading>Reading the log…</TabReading>}>
        <CheckLogViewer url={url} check={check} context={context} onClose={() => setOpenId(null)} />
      </Suspense>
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
