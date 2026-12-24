import {
  ChangeRequestChecksPane,
  type InspectorContext,
} from '@/features/change-request-inspector/components'

/*
 * The detail's Checks tab: the inspector's checks with their logs and re-runs. It loads in its own
 * chunk when the tab first shows.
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
  return <ChangeRequestChecksPane url={url} context={context} logs={logs} />
}
