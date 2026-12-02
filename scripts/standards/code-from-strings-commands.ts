/**
 * Command lines that run a JavaScript runtime on source text, for the code-from-strings rule
 * (scripts/standards/code-from-strings.ts): `node -e …`, `bun --print …`, `tsx -e …`, `node -`
 * and `node <<EOF` (source from standard input), `deno eval …`, a Dockerfile exec form
 * (`["node", "-e", …]`), and a workflow step that uses `actions/github-script`, whose `script:`
 * input is JavaScript in a string.
 *
 * The runtime word must be in command position: at the start of a command (after `^`, `;`, `&&`,
 * `||`, `|`, `&`, `(`, `$(`, a backtick, a `run:` key, a Dockerfile `RUN`, a quoted JSON value or
 * `sh -c '…'`), optionally after environment assignments and a launcher (`exec`, `env`,
 * `call`, `cross-env`, `bunx`, `npx`, `bun x`, `pnpm`/`yarn`/`npm` `dlx`/`exec`). So `docker run node -e
 * FOO=1` (docker's `-e`) and `echo node -e` pass. Lines continued with a trailing `\` (a backtick
 * in PowerShell, `^` in a .cmd file) are joined first. Comment lines are skipped. It is a text
 * match, so a runtime named through a variable (`$NODE -e`) gets past it.
 */

/** Files whose lines are commands: shell, workflows, package.json scripts, hooks, Docker, Make. */
const COMMAND_FILE =
  /(?:\.(?:sh|bash|ya?ml|ps1|cmd)|(?:^|\/)(?:package\.json|Makefile|Dockerfile[^/]*|\.husky\/[^/]+|\.openwaggle\/actions\.json))$/u
const WORKFLOW_FILE = /\.ya?ml$/u

const PATH_PREFIX = String.raw`["']?(?:[^\s;&|()'"\x60=<>]*[\\/])?`
const EXE = String.raw`(?:\.exe|\.cmd)?["']?`
const RUNTIME = String.raw`${PATH_PREFIX}(?:node|nodejs|bun|electron|deno|tsx|ts-node)${EXE}`
const COMMAND_START = String.raw`(?:^|[\n;&|(\x60]|\brun:|\bRUN\b|:\s*["']|-c\s+["'])\s*@?`
const ASSIGNMENTS = String.raw`(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s+)*`
const LAUNCHER = String.raw`(?:(?:exec|env|call|cross-env|bunx|npx|bun\s+x|(?:pnpm|yarn|npm)\s+(?:dlx|exec))(?:\s+-[^\s;&|]*)*\s+${ASSIGNMENTS})*`
const BOUNDARY = String.raw`(?=[\s=;&|'"\x60)]|$)`
const EVAL_FLAG = String.raw`(?:-e|-p|-pe|-ep|--eval|--print|--input-type)`
const OPTIONS = String.raw`(?:\s+-[^\s;&|'"\x60<]*)*?`
const READS_SOURCE = String.raw`${OPTIONS}(?:\s+${EVAL_FLAG}${BOUNDARY}|\s+-${BOUNDARY}|\s*<<)`
const DENO_EVAL = String.raw`${PATH_PREFIX}deno${EXE}\s+eval${BOUNDARY}`

/** A runtime in command position given an eval flag, `-` or a heredoc; or `deno eval`. */
const COMMAND = new RegExp(
  `${COMMAND_START}${ASSIGNMENTS}${LAUNCHER}(?:${RUNTIME}${READS_SOURCE}|${DENO_EVAL})`,
  'u',
)
/** A Dockerfile or JSON exec form: `["node", "-e", "…"]`. */
const EXEC_FORM = new RegExp(
  `\\[\\s*${RUNTIME}\\s*,(?:\\s*"-[^"]*"\\s*,)*?\\s*"(?:${EVAL_FLAG}|-)"`,
  'u',
)
const GITHUB_SCRIPT = /\buses:\s*["']?actions\/github-script@/u

const COMMENT_LINE = /^\s*(?:#|rem\s|::)/iu
const SHELL_CONTINUATION = /\\\s*$/u
const POWERSHELL_CONTINUATION = /`\s*$/u
const CMD_CONTINUATION = /\^\s*$/u

export type CommandKind = 'runtime-command-string' | 'workflow-script'

export interface CommandSite {
  readonly kind: CommandKind
  readonly offset: number
}

interface LogicalLine {
  readonly text: string
  readonly offset: number
}

export function isCommandFile(file: string) {
  return COMMAND_FILE.test(file)
}

/** A command line, in a command file or a string a call runs, that runs source text. */
export function isEvalCommandLine(line: string) {
  return COMMAND.test(line) || EXEC_FORM.test(line)
}

function continuationOf(file: string) {
  if (file.endsWith('.ps1')) return POWERSHELL_CONTINUATION
  if (file.endsWith('.cmd')) return CMD_CONTINUATION
  return SHELL_CONTINUATION
}

/** The file's lines with continued lines joined, each at the offset of its first physical line. */
function logicalLines(file: string, contents: string) {
  const continuation = continuationOf(file)
  const lines: LogicalLine[] = []
  let pending: LogicalLine | undefined
  let offset = 0
  for (const physical of contents.split('\n')) {
    const start = offset
    offset += physical.length + 1
    const line = physical.replace(/\r$/u, '')
    const joined: LogicalLine =
      pending === undefined
        ? { text: line, offset: start }
        : { text: `${pending.text} ${line.trimStart()}`, offset: pending.offset }
    const match = continuation.exec(joined.text)
    pending = match === null ? undefined : { ...joined, text: joined.text.slice(0, match.index) }
    if (pending === undefined) lines.push(joined)
  }
  if (pending !== undefined) lines.push(pending)
  return lines
}

/** Command lines in a command file that run source text; comment lines are skipped. */
export function commandSites(file: string, contents: string) {
  const workflow = WORKFLOW_FILE.test(file)
  return logicalLines(file, contents).flatMap(({ text, offset }) => {
    if (COMMENT_LINE.test(text)) return []
    const sites: CommandSite[] = []
    if (isEvalCommandLine(text)) sites.push({ kind: 'runtime-command-string', offset })
    if (workflow && GITHUB_SCRIPT.test(text)) sites.push({ kind: 'workflow-script', offset })
    return sites
  })
}
