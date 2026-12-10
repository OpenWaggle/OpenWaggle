/**
 * Output recorded from real shells at 80 columns, as a Session Host saves it as terminal history:
 * the person typed each line a key at a time. Only the user, host and folder names were replaced.
 * zsh echoes the first key of a line, then moves back over it with a backspace and draws the line
 * again; bash erases with `CSI K` and deletes inside a line with `CSI P`.
 */

const ZSH_PROMPT = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Juser@mac qa-proj % \x1b[K\x1b[?2004h'
// zsh's PROMPT_SP: a `%` the next prompt overwrites unless the output ended without a newline.
const ZSH_PROMPT_SP = `\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m${' '.repeat(79)}\r \r`
const ZSH_RUN = '\x1b[?2004l\r\r\n'

/** zsh 5.9 with no startup files, as `zsh -f` draws it. */
export const ZSH = [
  `${ZSH_PROMPT}e\becho before-exit-2${ZSH_RUN}`,
  'before-exit-2\r\n',
  `${ZSH_PROMPT_SP}${ZSH_PROMPT}e\becko\b \b\b \bho fixed${ZSH_RUN}`,
  'fixed\r\n',
  `${ZSH_PROMPT_SP}${ZSH_PROMPT}e\becho abc\b\bXbc\b\b${ZSH_RUN}`,
  'aXbc\r\n',
  `${ZSH_PROMPT_SP}${ZSH_PROMPT}e\becho abcd\b \b\b \b${ZSH_RUN}`,
  'ab\r\n',
  `${ZSH_PROMPT_SP}${ZSH_PROMPT}e\bexit${ZSH_RUN}`,
].join('')

const OMZ_PROMPT =
  '\r\x1b[0m\x1b[27m\x1b[24m\x1b[J\x1b[01;32m➜  \x1b[36mqa-proj\x1b[00m \x1b[K\x1b[?1h\x1b=\x1b[?2004h'
const OMZ_TITLE =
  '\x1b]2;user@mac:/Users/user/qa-proj\x07\x1b]1;../qa-proj\x07\x1b]7;file://mac.local/Users/user/qa-proj\x1b\\'
const OMZ_RUN = '\x1b[?1l\x1b>\x1b[?2004l\r\r\n'

/** zsh 5.9 with Oh My Zsh and its default theme. */
export const OH_MY_ZSH = [
  `${OMZ_PROMPT}c\bclear; echo after-clear${OMZ_RUN}`,
  '\x1b]2;clear; echo after-clear\x07\x1b]1;clear;\x07\x1b[3J\x1b[H\x1b[2Jafter-clear\r\n',
  `${ZSH_PROMPT_SP}${OMZ_TITLE}${OMZ_PROMPT}e\becko\b \b\b \bho fixed${OMZ_RUN}`,
  '\x1b]2;echo fixed\x07\x1b]1;echo\x07fixed\r\n',
  `${ZSH_PROMPT_SP}${OMZ_TITLE}${OMZ_PROMPT}e\bexit${OMZ_RUN}`,
  '\x1b]2;exit\x07\x1b]1;exit\x07',
].join('')

/** bash 3.2, the macOS system bash. */
export const BASH = [
  'bash-3.2$ ecko\b\x1b[K\b\x1b[Kho fixed\r\n',
  'fixed\r\n',
  'bash-3.2$ echo abcd\b\x1b[K\b\x1b[K\r\n',
  'ab\r\n',
  'bash-3.2$ echo abc\b\b\b\x1b[1Pbc\b\b\r\n',
  'bc\r\n',
  'bash-3.2$ exit\r\n',
  'exit\r\n',
].join('')
