/**
 * What a person reads when an extension's npm package or git repository cannot be fetched. Pi's
 * error names the whole command it ran (`npm install <name> --prefix <staging folder> …`) and
 * then every line the command printed, which fills the Extensions page and the CLI with a path
 * nobody needs. The full text goes to the log; this keeps the cause.
 */

/** Pi's message for a command that exited with an error: the command line, then its output. */
const COMMAND_FAILURE =
  /^(?<command>\S+) [^\n]*? failed with code (?<code>[^:\n]+)(?::\n(?<output>[\s\S]*))?$/u
const NPM_NOT_FOUND = /\bE404\b|\b404 Not Found\b/u
const NETWORK_CODE =
  /\b(?<code>ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH)\b/u
/** npm's prefix on each line it prints for an error, and the lines that only name its code. */
const NPM_LINE_PREFIX = /^npm (?:error|ERR!)\s*/u
const NPM_CODE_LINE = /^code \S+$/u
/** The hint Pi adds when git or ssh wanted to ask for a password. */
const GIT_CREDENTIALS_HINT = 'git cannot ask for a password'
/** Long enough for one line of npm's or git's error, short enough for one alert. */
const MAX_REASON_LENGTH = 300

function clip(text: string) {
  return text.length <= MAX_REASON_LENGTH ? text : `${text.slice(0, MAX_REASON_LENGTH - 1)}…`
}

function outputLines(output: string | undefined) {
  return (output ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function npmReason(output: string | undefined) {
  const text = output ?? ''
  if (NPM_NOT_FOUND.test(text)) return 'the package was not found on npm.'
  const network = NETWORK_CODE.exec(text)?.groups?.code
  if (network !== undefined) return `could not reach npm (${network}).`
  const first = outputLines(output)
    .map((line) => line.replace(NPM_LINE_PREFIX, ''))
    .find((line) => line.length > 0 && !NPM_CODE_LINE.test(line))
  return first ?? null
}

function gitReason(lines: readonly string[]) {
  const hint = lines.find((line) => line.startsWith(GIT_CREDENTIALS_HINT))
  const said = lines.filter((line) => !line.startsWith(GIT_CREDENTIALS_HINT))
  // git's own error lines say more than the progress lines before them.
  const first =
    said.find((line) => line.startsWith('fatal:') || line.startsWith('error:')) ?? said[0]
  if (first === undefined) return hint ?? null
  return hint === undefined ? first : `${first} ${hint}`
}

/**
 * The cause of a failed fetch in a line: for npm, that the package is not on npm, that npm could
 * not be reached, or the first line of npm's error; for git, its first `fatal:` or `error:` line,
 * else the first line it printed, with Pi's credential hint when it gave one. Any other message is
 * kept, clipped.
 */
export function fetchFailureReason(message: string, kind: 'npm' | 'git') {
  const failure = COMMAND_FAILURE.exec(message.trim())?.groups
  if (failure === undefined) return clip(message.trim())
  const fallback = `${failure.command ?? kind} failed with code ${failure.code ?? '?'}.`
  if (kind === 'npm') {
    return clip(npmReason(failure.output) ?? fallback)
  }
  return clip(gitReason(outputLines(failure.output)) ?? fallback)
}
