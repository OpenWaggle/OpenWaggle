export const INLINE_VISUALIZATION_PROTOCOL = {
  SCHEME: 'openwaggle-visualization',
  FRAME_HOST_PREFIX: 'frame-',
  DOCUMENT_PATH: '/document',
  LUCIDE_PATH: '/lucide.js',
  BASE_STYLE_PATH: '/base.css',
  /** The host runtime's script attribute that carries the Lucide runtime's URL. */
  LUCIDE_RUNTIME_ATTRIBUTE: 'data-lucide-src',
} as const

export const MAX_INLINE_VISUALIZATION_PATH_LENGTH = 32_768
/**
 * What an outcome report may carry (ADR 0111). The window cuts a longer text to its limit before
 * it sends the report, and main refuses one that is still longer: a report is measured, not
 * rejected, for a long message.
 */
export const MAX_INLINE_VISUALIZATION_OUTCOME_ERRORS = 32
export const MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH = 4096
export const MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH = 256
/** Serialized UTF-8 bound for reported and restored visualization state. */
export const MAX_INLINE_VISUALIZATION_STATE_BYTES = 16 * 1024
export const MAX_INLINE_VISUALIZATION_STATE_DEPTH = 20
export const MAX_INLINE_VISUALIZATION_STATE_NODES = 2_000
