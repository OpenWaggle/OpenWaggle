/**
 * The lazy chunk for quoting and copying what the transcript shows: the selection toolbar and the
 * reply serializer Copy response as text uses. Neither is part of a transcript's first paint, so
 * the chat surface loads them on first use and hands them its values (`TRANSCRIPT_SELECTION_HOST`).
 */
export { replyClipboardContent } from '../lib/reply-clipboard'
export { TranscriptSelectionToolbar } from './TranscriptSelectionToolbar'
