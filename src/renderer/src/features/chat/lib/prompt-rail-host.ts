import { ATTACHMENT_TEXT_PREFIX } from './chat-attachment-preview'
import type { PromptRailHost } from './prompt-rail-input'
import { NAVIGATION_GRACE_MS } from './transcript-navigation'
import { isPromptRow } from './transcript-rows'
import { NEW_TURN_TOP_OFFSET_PX } from './transcript-viewport-controller'
import { firstRowIndexBelow, TRANSCRIPT_ROW_KEY_ATTRIBUTE } from './transcript-viewport-geometry'

/** Prompts below which the rail is not worth its space, as in the Codex desktop app. */
export const PROMPT_RAIL_MIN_PROMPTS = 4

/** The chat surface's side of the prompt rail: loaded with the transcript, handed to the rail. */
export const PROMPT_RAIL_HOST: PromptRailHost = {
  minPrompts: PROMPT_RAIL_MIN_PROMPTS,
  landingTop: NEW_TURN_TOP_OFFSET_PX,
  arrivalGraceMs: NAVIGATION_GRACE_MS,
  rowKeyAttribute: TRANSCRIPT_ROW_KEY_ATTRIBUTE,
  attachmentPrefix: ATTACHMENT_TEXT_PREFIX,
  firstRowIndexBelow,
  isPromptRow,
}
