/**
 * Pure rules and constants for the one-time GitHub star prompt.
 *
 * Separate localStorage keys keep prompt counting from ever overwriting a recorded dismissal.
 */
export const GITHUB_STAR_PROMPT_URL = 'https://github.com/OpenWaggle/OpenWaggle'
export const GITHUB_STAR_PROMPT_SENT_KEY = 'openwaggle:github-star-prompt:sent'
export const GITHUB_STAR_PROMPT_DISMISSED_KEY = 'openwaggle:github-star-prompt:dismissed'
/** How long the focused window must go without input before showing the prompt. */
export const GITHUB_STAR_PROMPT_IDLE_MS = 30_000
/** How long the in-place thank-you state remains visible after starring succeeds. */
export const GITHUB_STAR_PROMPT_THANKED_MS = 5_000
const PROMPTS_BEFORE_ASKING = 5

export interface StarPromptDismissals {
  /** Dismissed earlier in this session, even if no persistent store could keep it. */
  readonly session: boolean
  readonly localStorage: boolean
  readonly settings: boolean
}

/** Whether the prompt may ask once `sent` prompts have been counted. */
export function asksAfterPrompts(sent: number) {
  return sent > PROMPTS_BEFORE_ASKING
}

/** Whether any dismissal source already recorded that the prompt should not appear. */
export function isStarPromptDismissed(dismissals: StarPromptDismissals) {
  return dismissals.session || dismissals.localStorage || dismissals.settings
}
