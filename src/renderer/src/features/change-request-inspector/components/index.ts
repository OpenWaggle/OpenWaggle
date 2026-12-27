/*
 * The Change request inspector's parts that the Pull requests page's detail shares (issue #702):
 * the Checks and Conversation tab bodies with their writes, the check log, the merge verdict and
 * the Markdown. Only lazy chunks import this index; the inspector itself loads from the feature's
 * root (`../index.tsx`).
 */
export { ChangeRequestChecksPane } from './ChangeRequestChecksPane'
export { ChangeRequestConversationTab } from './ChangeRequestConversationTab'
export type { ConversationDescription } from './ChangeRequestConversationExtras'
export { ChangeRequestMarkdown } from './ChangeRequestMarkdown'
export { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
export {
  type InspectorContext,
  ProviderLinkButton,
  providerName,
  providerOfUrl,
  requestNoun,
  TabReading,
  useOpenProviderLink,
} from './inspector-links'
export { InspectorMarkdownContext, type MarkdownImages } from './inspector-markdown'
export { CopyButton } from './CopyButton'
export { MergeVerdictGlyph } from './MergeVerdictGlyph'
