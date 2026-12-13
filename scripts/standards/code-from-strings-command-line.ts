/**
 * One command line that runs a JavaScript runtime on source text, for the code-from-strings rule
 * (scripts/standards/code-from-strings.ts): `node -e …`, `bun --print …`, `tsx -e …`, `node -`
 * and `node <<EOF` (source from standard input), `deno eval …`, and an exec form
 * (`["node", "-e", …]`).
 *
 * The runtime word must be in command position: at the start of a command (after `^`, `;`, `&&`,
 * `||`, `|`, `&`, `(`, `$(`, a backtick, a `run:` key, a Dockerfile `RUN`, a PowerShell assignment
 * `$name =`, `then`, `do`, `else`, `elif`, `if`, `while`, `until`, `!`, the quoted argument of
 * `sh -c` (any `-…c` flag, so `bash -lc`) or `cmd /c`), optionally after environment assignments and
 * launchers with their options and numbers (`exec`, `env`, `call`, `cross-env`, `bunx`, `npx`,
 * `bun x`, `pnpm`/`yarn`/`npm` `dlx`/`exec`, `timeout 30`, `sudo -E`, `time`, `nohup`, `nice`,
 * `command`, `xargs`, `xvfb-run -a`). The runtime may be a path, quoted when it holds spaces
 * (`& "C:\Program Files\nodejs\node.exe" -e …`). So `docker run node -e FOO=1` (docker's `-e`) and
 * `echo node -e` pass.
 *
 * Quoted text is an argument, not a command, so it is blanked before matching (`echo 'a; node -e b'`
 * and `grep -E "(node -e|bun -p)"` pass), except the string `sh -c` or `run:` runs, a quoted runtime
 * path, and a double-quoted string holding `$(…)` or a backtick, which runs. It is a text match, so a
 * runtime named through a variable (`$NODE -e`) gets past it.
 */

const RUNTIME_NAME = String.raw`(?:node|nodejs|bun|electron|deno|tsx|ts-node)`
const EXE = String.raw`(?:\.exe|\.cmd)?`
const UNQUOTED_PATH = String.raw`(?:[^\s;&|()'"\x60=<>]*[\\/])?`
/** A runtime word: bare, by path, or quoted (a quoted path may hold spaces). */
const RUNTIME = String.raw`(?:"(?:[^"\n]*[\\/])?${RUNTIME_NAME}${EXE}"|'(?:[^'\n]*[\\/])?${RUNTIME_NAME}${EXE}'|${UNQUOTED_PATH}${RUNTIME_NAME}${EXE})`
const COMMAND_START = String.raw`(?:^|[\n;&|(\x60]|\brun:|\bRUN\b|\$[\w:]+\s*=|-\w*c\s+["']|/[cC]\s)\s*["']?@?`
const KEYWORDS = String.raw`(?:(?:then|do|else|elif|if|while|until|!)\s+)*`
const ASSIGNMENTS = String.raw`(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|]*)\s+)*`
/**
 * A launcher's options (with a value each, `sudo -u root`) and numbers (`timeout 30s`), at most
 * eight: a digit word can be an option's value or a number, so an unbounded run backtracks
 * exponentially on a long line that does not match.
 */
const LAUNCHER_ARGUMENTS = String.raw`(?:\s+(?:-[^\s;&|]*(?:\s+[^-\s;&|'"][^\s;&|]*)?|\d[\w.]*)){0,8}`
const LAUNCHER_WORD = String.raw`(?:exec|env|call|cross-env|bunx|npx|bun\s+x|(?:pnpm|yarn|npm)\s+(?:dlx|exec)|timeout|sudo|time|nohup|nice|command|xargs|xvfb-run)`
const LAUNCHER = String.raw`(?:${LAUNCHER_WORD}${LAUNCHER_ARGUMENTS}\s+${ASSIGNMENTS})*`
const BOUNDARY = String.raw`(?=[\s=;&|'"\x60)]|$)`
const EVAL_FLAG = String.raw`(?:-e|-p|-pe|-ep|--eval|--print|--input-type)`
const OPTIONS = String.raw`(?:\s+-[^\s;&|'"\x60<]*)*?`
const READS_SOURCE = String.raw`${OPTIONS}(?:\s+${EVAL_FLAG}${BOUNDARY}|\s+-${BOUNDARY}|\s*<<)`
const DENO_EVAL = String.raw`${UNQUOTED_PATH}deno${EXE}\s+eval${BOUNDARY}`

/** A runtime in command position given an eval flag, `-` or a heredoc; or `deno eval`. */
const COMMAND = new RegExp(
  `${COMMAND_START}${KEYWORDS}${ASSIGNMENTS}${LAUNCHER}(?:${RUNTIME}${READS_SOURCE}|${DENO_EVAL})`,
  'u',
)
/** A Dockerfile or JSON exec form: `["node", "-e", "…"]`. */
const EXEC_FORM = new RegExp(
  `\\[\\s*${RUNTIME}\\s*,(?:\\s*"-[^"]*"\\s*,)*?\\s*"(?:${EVAL_FLAG}|-)"`,
  'u',
)

/** A quoted span: double-quoted with backslash escapes, or single-quoted. */
const QUOTED = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/gu
/** Text a quoted command string follows: `sh -c`, `bash -lc`, a workflow `run:`. */
const RUNS_NEXT_STRING = /(?:-\w*c|\brun:)\s*$/u
const RUNTIME_PATH = new RegExp(
  `^${UNQUOTED_PATH}${RUNTIME_NAME}${EXE}$|[\\\\/]${RUNTIME_NAME}${EXE}$`,
  'u',
)
const SUBSTITUTION = /\$\(|\x60/u

/** Whether a quoted span is code the line runs rather than an argument. */
function runsSpan(line: string, span: string, offset: number) {
  const content = span.slice(1, -1)
  if (RUNTIME_PATH.test(content)) return true
  if (span.startsWith('"') && SUBSTITUTION.test(content)) return true
  return RUNS_NEXT_STRING.test(line.slice(0, offset))
}

/** The line with every quoted argument blanked to an empty pair of quotes. */
function withoutQuotedArguments(line: string) {
  if (!line.includes('"') && !line.includes("'")) return line
  return line.replace(QUOTED, (span: string, offset: number) =>
    runsSpan(line, span, offset) ? span : `${span.charAt(0)}${span.charAt(0)}`,
  )
}

/** A command line, in a command file or a string a call runs, that runs source text. */
export function isEvalCommandLine(line: string) {
  return COMMAND.test(withoutQuotedArguments(line)) || EXEC_FORM.test(line)
}

/** A workflow step whose `shell:` is a JavaScript runtime, which runs its `run:` text. */
const JAVASCRIPT_SHELL = new RegExp(
  `^\\s*(?:-\\s+)?shell:\\s*["']?${UNQUOTED_PATH}${RUNTIME_NAME}${EXE}(?=\\s|["']|$)`,
  'u',
)

export function isJavaScriptShell(line: string) {
  return JAVASCRIPT_SHELL.test(line)
}
