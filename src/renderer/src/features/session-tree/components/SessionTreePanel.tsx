import { useSessionTreePanelController } from '../hooks/useSessionTreePanelController'
import type { SessionTreePanelProps } from '../model'
import { SessionTreePanelContent } from './SessionTreePanelContent'
import { SessionTreePanelFilters } from './SessionTreePanelFilters'
import { SessionTreePanelHeader } from './SessionTreePanelHeader'

export function SessionTreePanel({
  sessionId,
  onClose,
}: SessionTreePanelProps & {
  /** The Session the route shows, or null before the first message. */
  readonly sessionId: string | null
}) {
  const panel = useSessionTreePanelController(onClose, sessionId)

  return (
    <section className="flex h-full min-w-0 flex-col bg-diff-bg" aria-label="Session Tree">
      <SessionTreePanelHeader onClose={panel.header.onClose} />
      <SessionTreePanelFilters filters={panel.filters} />
      <SessionTreePanelContent content={panel.content} sessionOpen={sessionId !== null} />
    </section>
  )
}
