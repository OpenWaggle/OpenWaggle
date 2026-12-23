/**
 * The change request chunk: the `#` list and chip of the composer, the linking of a sent
 * message's mentions, and a transcript link's preview and menu. One dynamic entry for all of them
 * (`lib/load-change-request-chunk.ts`), so they cost one file. It imports nothing the first load
 * or the chat surface has; what it needs of theirs comes in as peers (`model/chunk-peers.ts`).
 */
export { linkWhenDelivered } from '../lib/link-mentioned-change-requests'
export { ChangeRequestLinkPreview } from './ChangeRequestLinkPreview'
export { ChangeRequestMentionChip } from './ChangeRequestMentionChip'
export { ChangeRequestMentionTypeahead } from './ChangeRequestMentionTypeahead'
