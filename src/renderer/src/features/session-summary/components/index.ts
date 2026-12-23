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
