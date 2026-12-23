export { ChangeRequestComposer } from './ChangeRequestComposer'
// The Change request inspector shows the same setup notices. The notice stays second, where the
// inspector was: Rolldown names a shared chunk after the module it runs last, and the chat surface
// lists that chunk by name, so a longer name costs renderer.chat-surface.bytes.
export { SourceControlAttentionNotice } from './SourceControlAttentionNotice'
export { LinkedItemsPanel } from './LinkedItemsPanel'
export type { SessionSummaryExtensionSidePanelTarget } from './ExtensionSessionSummarySections'
export { openChangeRequestAtDestination } from './open-change-request'
export { SessionResourcesPanel } from './SessionResourcesPanel'
export { SessionResourceViewer } from './SessionResourceViewer'
export { SessionSummaryHub } from './SessionSummaryHub'
export { providerSiteLabel } from '../model/change-request-attention'
// The Change request inspector's header mounts the same watch toggle as a Summary row.
export { ChangeRequestWatchToggle } from './ChangeRequestWatchToggle'
// Every linked change request surface outside the Summary loads through this entry too
// (`lib/load-session-summary-components.ts`): another entry would split shared first-load chunks.
export {
  ChangeRequestLinkPreview,
  ChangeRequestMentionChip,
  ChangeRequestMentionTypeahead,
  linkWhenDelivered,
  SessionChangeRequestGlyph,
  SidebarChangeRequestReader,
} from '@/features/change-request-links/components'
