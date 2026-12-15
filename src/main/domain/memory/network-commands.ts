/**
 * Whether a `bash` or PowerShell command reads from the network (#622 decision 15): it contains a
 * URL, or one of its commands starts a known network program. The programs are data, so the list
 * grows without touching the rule. A command can slip past it, such as a script that downloads a
 * page; the user documentation says so.
 */

/**
 * Programs that reach the network whenever they run (`null`), or only with one of the listed
 * subcommands. Data, so the list grows without touching the rule.
 */
const NETWORK_PROGRAMS: ReadonlyMap<string, readonly string[] | null> = new Map<
  string,
  readonly string[] | null
>([
  ['curl', null],
  ['wget', null],
  ['gh', null],
  ['glab', null],
  ['npx', null],
  ['bunx', null],
  ['pnpx', null],
  ['http', null],
  ['https', null],
  ['xh', null],
  ['aria2c', null],
  ['ssh', null],
  ['scp', null],
  ['sftp', null],
  ['ftp', null],
  ['telnet', null],
  ['nc', null],
  ['ncat', null],
  ['lynx', null],
  ['w3m', null],
  ['invoke-webrequest', null],
  ['invoke-restmethod', null],
  ['iwr', null],
  ['irm', null],
  ['start-bitstransfer', null],
  ['git', ['clone', 'fetch', 'pull', 'ls-remote', 'submodule']],
  ['pip', ['install', 'download']],
  ['pip3', ['install', 'download']],
  ['uv', ['add', 'pip', 'tool']],
  ['uvx', null],
  ['pipx', ['install', 'run']],
  ['npm', ['install', 'i', 'add', 'exec', 'view', 'info', 'show', 'create', 'init']],
  ['pnpm', ['install', 'i', 'add', 'dlx', 'create']],
  ['yarn', ['add', 'install', 'dlx', 'create', 'info']],
  ['bun', ['add', 'install', 'i', 'x', 'create']],
  ['cargo', ['install', 'fetch', 'add']],
  ['go', ['get', 'install']],
  ['gem', ['install', 'fetch']],
  ['brew', ['install', 'fetch', 'info']],
  ['apt', ['install', 'download']],
  ['apt-get', ['install', 'download']],
  ['docker', ['pull']],
])

/** Text in a command that reaches the network wherever it appears, such as .NET's web client. */
const NETWORK_COMMAND_PATTERNS: readonly RegExp[] = [
  /\bNet\.WebClient\b/i,
  /\bHttpClient\b/i,
  /\bDownload(?:String|File|Data)\b/i,
]

/** A URL with any scheme but `file:`, which names a local file. */
const URL_PATTERN = /\b(?!file:)[a-z][a-z0-9+.-]*:\/\/[^\s'"`]/i

/** Where one command of a line ends and the next starts, subshells included. */
const COMMAND_SEPARATOR = /\|\||&&|[;|&\n()`{}]|\$\(/
const WORD_SEPARATOR = /\s+/
const QUOTES = /^['"]+|['"]+$/g
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const EXECUTABLE_SUFFIX = /\.(?:exe|cmd|bat|ps1)$/i
/** Words that run the command after them. */
const COMMAND_PREFIXES: ReadonlySet<string> = new Set([
  'sudo',
  'env',
  'time',
  'nohup',
  'command',
  'exec',
  'nice',
  'xargs',
  'then',
  'do',
  'else',
  '!',
  '&',
  '.',
])
/** Git's options that take the next word as their value (`git -C dir fetch`). */
const OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set(['-C', '-c'])
/** Such an option and its value. */
const OPTION_AND_VALUE_WORDS = 2

function programName(word: string) {
  const base = word.split(/[\\/]/).pop() ?? word
  return base.replace(EXECUTABLE_SUFFIX, '').toLowerCase()
}

/** The words of one command, from its program on, without env assignments and prefixes. */
function commandWords(segment: string) {
  const words = segment
    .trim()
    .split(WORD_SEPARATOR)
    .map((word) => word.replace(QUOTES, ''))
    .filter((word) => word.length > 0)
  let start = 0
  while (start < words.length) {
    const word = words[start] ?? ''
    if (!ENV_ASSIGNMENT.test(word) && !COMMAND_PREFIXES.has(word.toLowerCase())) break
    start += 1
  }
  return words.slice(start)
}

/** The command's first argument that is not an option, skipping an option's value. */
function subcommandOf(words: readonly string[]) {
  let index = 1
  while (index < words.length) {
    const word = words[index] ?? ''
    if (!word.startsWith('-')) return word.toLowerCase()
    index += OPTIONS_WITH_VALUE.has(word) ? OPTION_AND_VALUE_WORDS : 1
  }
  return undefined
}

function startsNetworkProgram(segment: string) {
  const words = commandWords(segment)
  const program = words[0]
  if (program === undefined) return false
  const name = programName(program)
  if (!NETWORK_PROGRAMS.has(name)) return false
  const subcommands = NETWORK_PROGRAMS.get(name)
  if (!subcommands) return true
  const subcommand = subcommandOf(words)
  return subcommand !== undefined && subcommands.includes(subcommand)
}

/**
 * Whether a shell command reads from the network: it contains a URL, or one of its commands starts
 * a known network program. Commands chained with `&&`, `;`, pipes and subshells are each checked.
 */
export function commandReachesNetwork(command: string) {
  if (URL_PATTERN.test(command)) return true
  if (NETWORK_COMMAND_PATTERNS.some((pattern) => pattern.test(command))) return true
  return command.split(COMMAND_SEPARATOR).some(startsNetworkProgram)
}
