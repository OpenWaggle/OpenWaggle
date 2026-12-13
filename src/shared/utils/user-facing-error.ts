import { redactSensitiveText } from './redact'

const MAX_USER_FACING_DETAIL_LENGTH = 600

/**
 * Error detail that is safe to show beyond the Host log: secrets redacted, the home directory
 * shortened to `~`, and the text bounded. The Host applies it to a failed Run's classified message;
 * a renderer that rebuilds a failed turn's card from the transcript applies it to the same message,
 * each with the home directory it has. Pure, and importing nothing but the redaction, so the
 * renderer can load it on demand.
 */
export function userFacingErrorText(detail: string, homeDirectory: string | null) {
  const redacted = redactSensitiveText(
    homeDirectory ? detail.split(homeDirectory).join('~') : detail,
  )
  return redacted.length > MAX_USER_FACING_DETAIL_LENGTH
    ? `${redacted.slice(0, MAX_USER_FACING_DETAIL_LENGTH)}…`
    : redacted
}
