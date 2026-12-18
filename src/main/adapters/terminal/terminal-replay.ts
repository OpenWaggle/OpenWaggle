import { TERMINAL } from '@shared/constants/resource-limits'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { retainTerminalHistorySuffix } from './terminal-history-retention'
import { stripTerminalReplaySequences } from './terminal-history-sanitizer'

const COLD_REPLAY_RESERVED_LINES = 2
const COLD_REPLAY_TRAILING_LINE_BREAK = '\r\n'

/**
 * Restores a predictable primary-screen state without erasing the transcript.
 * DECSTR resets a stale DECSTBM region and origin mode without moving the
 * cursor; the explicit resets cover SGR, insert/mouse/paste/keypad/keyboard
 * modes, character sets, and hyperlinks. It sends no `CSI r` or `CSI ? 6 l`:
 * both move the cursor home, so the banner after them overprinted the first
 * visible line of the history.
 */
export const COLD_REPLAY_STATE_BOUNDARY = [
  '\x1b[0m',
  '\x1b[!p',
  '\x1b[?25h',
  '\x1b[?1000;1002;1003;1005;1006;1015l',
  '\x1b[?2004l',
  '\x1b[4l',
  '\x1b[>4;0m',
  '\x1b[=0u',
  '\x1b(B',
  '\x0f',
  '\x1b>',
  '\x1b]8;;\x1b\\',
].join('')

export const PREVIOUS_TERMINAL_SESSION_SEPARATOR =
  '\x1b[2m── Previous terminal session ──\x1b[0m\r\n'

/**
 * What separates a new shell's output from the history it starts below. The Host saves it after
 * that history too, so a later cold replay still shows this banner and the old shell's last row:
 * without it the new shell's first prompt, which starts with a carriage return, drew over that row.
 * `history` is what the replay shows: sanitized, so a line break followed only by sequences the
 * replay drops still counts as the last thing written.
 */
function coldReplaySessionBoundary(history: string) {
  const trailingLineBreak = history.endsWith('\n') ? '' : COLD_REPLAY_TRAILING_LINE_BREAK
  return trailingLineBreak + COLD_REPLAY_STATE_BOUNDARY + PREVIOUS_TERMINAL_SESSION_SEPARATOR
}

/**
 * Builds a bounded, inert transcript for a fresh emulator/PTY generation.
 * The historical body comes first: even an unrecognized old control cannot
 * erase or restyle the boundary label or leak state into the new prompt.
 */
/** The boundary the Host saves after `history`, built from the same text the replay shows. */
export function savedColdReplaySessionBoundary(history: string) {
  return coldReplaySessionBoundary(stripTerminalReplaySequences(history))
}

export function coldTerminalReplay(history: string) {
  if (history.length === 0) return ''
  const sanitized = stripTerminalReplaySequences(history)
  const reservedBytes = utf8ByteLength(
    COLD_REPLAY_TRAILING_LINE_BREAK +
      COLD_REPLAY_STATE_BOUNDARY +
      PREVIOUS_TERMINAL_SESSION_SEPARATOR,
  )
  const body = retainTerminalHistorySuffix(
    sanitized,
    TERMINAL.MAX_SCROLLBACK_LINES - COLD_REPLAY_RESERVED_LINES,
    TERMINAL.MAX_SCROLLBACK_BYTES - reservedBytes,
  ).text
  return body + coldReplaySessionBoundary(body)
}
