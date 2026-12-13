/**
 * Command files that run a JavaScript runtime on source text, for the code-from-strings rule
 * (scripts/standards/code-from-strings.ts). Each command line is matched by
 * scripts/standards/code-from-strings-command-line.ts.
 *
 * Shell (`.sh`, `.bash`, and an extensionless file with a `sh`, `bash`, `zsh`, `dash` or `ksh`
 * shebang), workflows and composite actions, git hooks, Dockerfiles, Makefiles, PowerShell and cmd
 * scripts are read line by line: lines continued with a trailing `\` (a backtick in PowerShell, `^`
 * in a .cmd file) are joined first, and comment lines are skipped. package.json is read as JSON and
 * only its `scripts` values are commands; `.openwaggle/actions.json` likewise, only its `command`
 * values. A workflow step that uses `actions/github-script` (its `script:` input) or whose `shell:` is
 * a JavaScript runtime (`shell: node {0}`, bun, deno, tsx) runs JavaScript text.
 */
import { isEvalCommandLine, isJavaScriptShell } from './code-from-strings-command-line'

/** Files whose lines are commands: shell, workflows, hooks, Docker, Make, PowerShell, cmd. */
const LINE_COMMAND_FILE =
  /(?:\.(?:sh|bash|ya?ml|ps1|cmd)|(?:^|\/)(?:Makefile|Dockerfile[^/]*|\.husky\/[^/]+))$/u
const PACKAGE_JSON = /(?:^|\/)package\.json$/u
const ACTIONS_JSON = /(?:^|\/)\.openwaggle\/actions\.json$/u
const WORKFLOW_FILE = /\.ya?ml$/u
/** An extensionless file run by a POSIX shell. */
const SHELL_SHEBANG = /^#!\s*\S*?(?:\/|\benv\s+(?:-\S+\s+)*)(?:sh|bash|zsh|dash|ksh)(?:\s|$)/u
const JSON_STRING = /"((?:[^"\\\n]|\\.)*)"/gu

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

function isExtensionless(file: string) {
  return !(file.split('/').at(-1) ?? '').includes('.')
}

/** A file read as commands, by its name. */
export function isCommandFile(file: string) {
  return LINE_COMMAND_FILE.test(file) || PACKAGE_JSON.test(file) || ACTIONS_JSON.test(file)
}

/** An extensionless file a POSIX shell runs, by its shebang. */
export function isShellScript(file: string, contents: string) {
  return isExtensionless(file) && SHELL_SHEBANG.test(contents)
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

function lineSites(file: string, contents: string) {
  const workflow = WORKFLOW_FILE.test(file)
  return logicalLines(file, contents).flatMap(({ text, offset }) => {
    if (COMMENT_LINE.test(text)) return []
    const sites: CommandSite[] = []
    if (isEvalCommandLine(text)) sites.push({ kind: 'runtime-command-string', offset })
    if (workflow && (GITHUB_SCRIPT.test(text) || isJavaScriptShell(text))) {
      sites.push({ kind: 'workflow-script', offset })
    }
    return sites
  })
}

function isJsonObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function entriesOf(value: object) {
  const entries: readonly (readonly [string, unknown])[] = Object.entries(value)
  return entries
}

/** Every string under a key named `key`, at any depth. */
function valuesNamed(value: unknown, key: string): string[] {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value
    return items.flatMap((item) => valuesNamed(item, key))
  }
  if (!isJsonObject(value)) return []
  return entriesOf(value).flatMap(([name, item]) =>
    name === key && typeof item === 'string' ? [item] : valuesNamed(item, key),
  )
}

/** package.json's `scripts` values, or actions.json's `command` values. */
function jsonCommands(file: string, parsed: unknown) {
  if (!PACKAGE_JSON.test(file)) return valuesNamed(parsed, 'command')
  const scripts = isJsonObject(parsed) && 'scripts' in parsed ? parsed.scripts : undefined
  if (!isJsonObject(scripts)) return []
  return entriesOf(scripts).flatMap(([, item]) => (typeof item === 'string' ? [item] : []))
}

function parseJson(contents: string) {
  try {
    const parsed: unknown = JSON.parse(contents)
    return { parsed }
  } catch {
    return undefined
  }
}

function commandStringSite(offset: number) {
  const site: CommandSite = { kind: 'runtime-command-string', offset }
  return site
}

/** A JSON command file's commands that run source text, each at its string's offset. */
function jsonSites(file: string, contents: string) {
  const json = parseJson(contents)
  if (json === undefined) {
    // A file that does not parse: every string on every line is read as a command.
    return [...contents.matchAll(JSON_STRING)]
      .filter(([, text]) => isEvalCommandLine(text ?? ''))
      .map((match) => commandStringSite(match.index))
  }
  return jsonCommands(file, json.parsed)
    .filter(isEvalCommandLine)
    .map((command) => commandStringSite(Math.max(0, contents.indexOf(JSON.stringify(command)))))
}

/** Command lines in a command file that run source text. */
export function commandSites(file: string, contents: string) {
  if (PACKAGE_JSON.test(file) || ACTIONS_JSON.test(file)) return jsonSites(file, contents)
  return lineSites(file, contents)
}
