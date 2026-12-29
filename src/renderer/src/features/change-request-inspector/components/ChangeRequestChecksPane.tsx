import { lazy, Suspense, useRef, useState } from 'react'
import { useChangeRequestChecks } from '@/queries/change-request-reads'
import { ChangeRequestChecksTab } from './ChangeRequestChecksTab'
import type { CheckLogSlot } from './ChangeRequestCheckRow'
import type { InspectorFocusRequest } from '../model/inspector-focus'
import { useCheckLogFocus, useCheckLogLanding } from './inspector-focus-landing'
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
 * Asked to open at a check (the sidebar card's failed check), it opens that check's log once the
 * checks are read.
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
  const container = useRef<HTMLDivElement>(null)
  const { outcome } = useChangeRequestChecks(url)
  const landing = useCheckLogLanding({
    // A failed read has no check to land on; it is read all the same.
    checks: outcome === null ? null : outcome.ok ? outcome.value.checks : [],
    logs,
  })
  // The asked-for log opens in the render that finds its check, so its Log button can take focus.
  const [landed, setLanded] = useState<InspectorFocusRequest | null>(null)
  if (landing !== null && landed !== landing.focus.request) {
    setLanded(landing.focus.request)
    if (landing.check !== null) setOpenId(landing.check.id)
  }
  useCheckLogFocus(landing, container)
  const log: CheckLogSlot = {
    openId,
    onToggle: (check) => setOpenId(openId === check.id ? null : check.id),
    render: (check) => (
      <Suspense fallback={<TabReading>Reading the log…</TabReading>}>
        <CheckLogViewer url={url} check={check} context={context} onClose={() => setOpenId(null)} />
      </Suspense>
    ),
  }
  if (logs) {
    return (
      <div ref={container} className="contents">
        <ChangeRequestChecksTab url={url} context={context} log={log} />
      </div>
    )
  }
  // Without logs the list is all there is, and it scrolls in the tab.
  return (
    <div ref={container} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <ChangeRequestChecksTab url={url} context={context} />
    </div>
  )
}
