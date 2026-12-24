/*
 * The Change request inspector's parts that the Pull requests page's detail shares (issue #702):
 * the Checks and Conversation tab bodies, the merge verdict and the Markdown. Only lazy chunks
 * import this index; the inspector itself loads from the feature's root (`../index.tsx`).
 */
export {
  CHECK_LOG_TOGGLE_ATTRIBUTE,
  type CheckLogSlot,
  ChangeRequestChecksTab,
} from './ChangeRequestChecksTab'
export { ChangeRequestConversationTab } from './ChangeRequestConversationTab'
export type { ConversationDescription } from './ChangeRequestConversationExtras'
export { ChangeRequestMarkdown } from './ChangeRequestMarkdown'
export { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
export {
  type InspectorContext,
  ProviderLinkButton,
  providerName,
  requestNoun,
  TabReading,
  useOpenProviderLink,
} from './inspector-links'
export { InspectorMarkdownContext } from './inspector-markdown'
