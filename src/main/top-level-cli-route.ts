import { editDistance } from './top-level-cli-edit-distance'
import { renamedGroupMessage } from './top-level-cli-renamed-groups'
import { routeSessionLinkLaunch, type SessionLinkLaunchRoute } from './top-level-cli-session-link'

/** Command groups owned by an existing `*-cli-entry.ts` module. */
const TOP_LEVEL_CLI_GROUPS = [
  'hive',
  'schedules',
  'waggle',
  'agents',
  'access',
  'mcp',
  'extensions',
  'update',
  'recovery',
  'browser',
] as const

type TopLevelCliGroup = (typeof TOP_LEVEL_CLI_GROUPS)[number]

/** Commands implemented by the top-level CLI itself. */
const TOP_LEVEL_CLI_COMMANDS = ['run', 'status', 'host', 'setup', 'uninstall', 'providers'] as const

export type TopLevelCliCommand = (typeof TOP_LEVEL_CLI_COMMANDS)[number]

/** The detached Session Host launch command. Never advertised or suggested. */
const INTERNAL_COMMANDS = new Set(['session-host-internal'])

const HELP_TOKENS = new Set(['help', '-h', '--help'])
const VERSION_TOKENS = new Set(['version', '-v', '-V', '--version'])
const HELP_FLAGS = new Set(['-h', '--help'])

/**
 * The groups ADR 0053 renamed to `hive`. They are not accepted: the command fails as unknown and
 * names its replacement.
 */

/** Hive subcommands a user may type without the `hive` group. */
const HIVE_SUBCOMMAND_HINTS = new Set([
  'archive',
  'create',
  'export',
  'fork',
  'launch',
  'list',
  'message',
  'read',
  'search',
  'spawn',
  'steer',
  'wait',
  'watch',
])

/** Legacy macOS process serial number argument added by some launchers. */
const MACOS_PROCESS_SERIAL_NUMBER_PREFIX = '-psn_'
const LONG_OPTION_PREFIX = '--'
/** macOS user-defaults overrides such as `open -a OpenWaggle --args -AppleLanguages '(de)'`. */
const MACOS_DEFAULTS_OVERRIDE = /^-(?:Apple|NS)[A-Za-z]+$/

const SHORT_WORD_LENGTH = 4
const SHORT_WORD_MAX_DISTANCE = 1
const LONG_WORD_MAX_DISTANCE = 2
const MINIMUM_PREFIX_LENGTH = 3
const HOME_PREFIXES = ['~/', '~\\'] as const
const OPTION_VALUE_SEPARATOR = '='
/** Chromium's verbose-logging switch is `--v=<level>`; a bare `--v` is a mistyped version flag. */
const SHORT_LONG_OPTION_TYPOS: Readonly<Record<string, string>> = {
  '--h': '--help',
  '--v': '--version',
}
const TOP_LEVEL_OPTIONS = ['--help', '--version'] as const
const GROUP_HELP_FLAG_ARGUMENT_COUNT = 2

export type CliPathKind = 'directory' | 'file' | 'missing'

/** The path operations routing needs, given by the caller so the boot shim loads no Effect. */
export interface TopLevelCliPathOperations {
  readonly isAbsolute: (path: string) => boolean
  readonly join: (...paths: string[]) => string
  readonly resolve: (...paths: string[]) => string
  readonly dirname: (path: string) => string
}

export interface TopLevelCliEnvironment {
  readonly workingDirectory: string
  readonly homeDirectory: string
  readonly path: TopLevelCliPathOperations
  readonly pathKind: (absolutePath: string) => CliPathKind
  /**
   * Packaged builds are launched by people and desktop shells, never with an app path, so a
   * bare word after an unknown switch can only be a mistake. Development launches put the app
   * path after automation switches (`electron --inspect=0 .`).
   */
  readonly isPackaged: boolean
}

export type TopLevelCliRoute =
  | { readonly kind: 'gui' }
  | { readonly kind: 'open-project'; readonly projectPath: string }
  | SessionLinkLaunchRoute
  | { readonly kind: 'delegate'; readonly argv: readonly string[] }
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | {
      readonly kind: 'command'
      readonly command: TopLevelCliCommand
      readonly argv: readonly string[]
    }
  | {
      readonly kind: 'usage-error'
      readonly message: string
      /** Report as a `--json` error envelope instead of usage text (#351). */
      readonly machine?: boolean
    }

function isGroup(value: string): value is TopLevelCliGroup {
  return TOP_LEVEL_CLI_GROUPS.some((group) => group === value)
}

function isCommand(value: string): value is TopLevelCliCommand {
  return TOP_LEVEL_CLI_COMMANDS.some((command) => command === value)
}

function maximumDistance(value: string) {
  return value.length <= SHORT_WORD_LENGTH ? SHORT_WORD_MAX_DISTANCE : LONG_WORD_MAX_DISTANCE
}

/** The closest advertised command for a mistyped word, if one is close enough. */
export function suggestTopLevelCommand(value: string) {
  const lowered = value.toLowerCase()
  const candidates = [...TOP_LEVEL_CLI_GROUPS, ...TOP_LEVEL_CLI_COMMANDS, 'help', 'version']
  const prefixMatches = candidates.filter(
    (candidate) => lowered.length >= MINIMUM_PREFIX_LENGTH && candidate.startsWith(lowered),
  )
  if (prefixMatches.length === 1) return prefixMatches[0]
  let best: { readonly candidate: string; readonly distance: number } | null = null
  for (const candidate of candidates) {
    const distance = editDistance(lowered, candidate)
    if (distance > maximumDistance(candidate)) continue
    if (!best || distance < best.distance) best = { candidate, distance }
  }
  return best?.candidate
}

function suggestOption(name: string) {
  const lowered = name.toLowerCase()
  const shortTypo = SHORT_LONG_OPTION_TYPOS[lowered]
  if (shortTypo) return shortTypo
  return TOP_LEVEL_OPTIONS.find(
    (candidate) => name !== candidate && editDistance(lowered, candidate) <= LONG_WORD_MAX_DISTANCE,
  )
}

function looksLikePath(value: string, environment: TopLevelCliEnvironment) {
  return (
    value === '.' ||
    value === '..' ||
    value === '~' ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    HOME_PREFIXES.some((prefix) => value.startsWith(prefix)) ||
    value.includes('/') ||
    value.includes('\\') ||
    environment.path.isAbsolute(value) ||
    /^[A-Za-z]:/.test(value)
  )
}

function resolveUserPath(value: string, environment: TopLevelCliEnvironment) {
  if (value === '~') return environment.homeDirectory
  const prefix = HOME_PREFIXES.find((candidate) => value.startsWith(candidate))
  if (prefix) return environment.path.join(environment.homeDirectory, value.slice(prefix.length))
  return environment.path.resolve(environment.workingDirectory, value)
}

function usageError(message: string) {
  const route: TopLevelCliRoute = { kind: 'usage-error', message }
  return route
}

function renamedGroupRoute(argv: readonly string[]) {
  const message = renamedGroupMessage(argv)
  if (!message) return undefined
  const machine = argv.includes('--json') || argv.includes('--jsonl')
  return {
    kind: 'usage-error',
    message,
    ...(machine ? { machine } : {}),
  } satisfies TopLevelCliRoute
}

function unknownCommand(value: string) {
  const renamed = renamedGroupMessage([value])
  if (renamed) return renamed
  const suggestion = suggestTopLevelCommand(value)
  if (suggestion) return `unknown command '${value}'. Did you mean '${suggestion}'?`
  if (HIVE_SUBCOMMAND_HINTS.has(value)) {
    return `unknown command '${value}'. Did you mean 'hive ${value}'?`
  }
  return `unknown command '${value}'.`
}

function routeHelp(argv: readonly string[]) {
  const [, topic, ...rest] = argv
  if (topic === undefined) return { kind: 'help' } satisfies TopLevelCliRoute
  if (rest.length > 0) return usageError('help accepts one command name.')
  if (isGroup(topic)) {
    return { kind: 'delegate', argv: groupHelpArgv(topic) } satisfies TopLevelCliRoute
  }
  if (isCommand(topic)) {
    return { kind: 'command', command: topic, argv: ['--help'] } satisfies TopLevelCliRoute
  }
  if (HELP_TOKENS.has(topic) || VERSION_TOKENS.has(topic)) {
    return { kind: 'help' } satisfies TopLevelCliRoute
  }
  return usageError(`no help topic '${topic}'.`)
}

function groupHelpArgv(group: TopLevelCliGroup) {
  // `update` reports usage through its --help flag, and `access` when run without a command.
  if (group === 'update') return [group, '--help']
  if (group === 'access') return [group]
  return [group, 'help']
}

function routeGroup(group: TopLevelCliGroup, argv: readonly string[]) {
  // Only the exact `<group> -h|--help` form is rewritten, so message payloads that happen
  // to contain a help flag are never reinterpreted.
  const onlyArgument = argv.length === GROUP_HELP_FLAG_ARGUMENT_COUNT ? argv[1] : undefined
  if (onlyArgument !== undefined && HELP_FLAGS.has(onlyArgument)) {
    return { kind: 'delegate', argv: groupHelpArgv(group) } satisfies TopLevelCliRoute
  }
  return { kind: 'delegate', argv } satisfies TopLevelCliRoute
}

function routeLongOption(
  first: string,
  argv: readonly string[],
  environment: TopLevelCliEnvironment,
) {
  const separator = first.indexOf(OPTION_VALUE_SEPARATOR)
  const name = separator === -1 ? first : first.slice(0, separator)
  if (separator !== -1 && TOP_LEVEL_OPTIONS.some((option) => option === name)) {
    return usageError(`${name} does not accept a value.`)
  }
  // `--status` and the like are commands written as switches; no Electron switch has those names.
  const commandName = name.slice(LONG_OPTION_PREFIX.length)
  if (separator === -1 && (isGroup(commandName) || isCommand(commandName))) {
    return usageError(`unknown option '${first}'. Did you mean '${commandName}'?`)
  }
  const suggestion = separator === -1 || name !== '--v' ? suggestOption(name) : undefined
  if (suggestion) return usageError(`unknown option '${first}'. Did you mean '${suggestion}'?`)
  const stray = argv.slice(1).find((token) => !token.startsWith('-'))
  if (environment.isPackaged && stray !== undefined) {
    return usageError(`unknown option '${first}' before '${stray}'.`)
  }
  // Long switches configure Electron and Chromium (automation, CDP, sandboxing, updater
  // relaunches, and the app's own launch markers); they have always started the desktop app.
  return { kind: 'gui' } satisfies TopLevelCliRoute
}

function routeOption(first: string, argv: readonly string[], environment: TopLevelCliEnvironment) {
  if (first === '--') return usageError("unexpected '--' before a command.")
  if (first.startsWith('--')) return routeLongOption(first, argv, environment)
  if (first.startsWith(MACOS_PROCESS_SERIAL_NUMBER_PREFIX)) {
    return { kind: 'gui' } satisfies TopLevelCliRoute
  }
  if (MACOS_DEFAULTS_OVERRIDE.test(first)) return { kind: 'gui' } satisfies TopLevelCliRoute
  return usageError(`unknown option '${first}'.`)
}

function routeWord(first: string, argv: readonly string[], environment: TopLevelCliEnvironment) {
  const candidatePath = resolveUserPath(first, environment)
  const kind = environment.pathKind(candidatePath)
  if (kind === 'directory') {
    if (argv.length > 1) {
      return usageError(`unexpected argument '${argv[1] ?? ''}' after project path '${first}'.`)
    }
    return { kind: 'open-project', projectPath: candidatePath } satisfies TopLevelCliRoute
  }
  if (kind === 'file') {
    // A file named on the command line opens its folder. (macOS delivers files dropped on
    // the app icon as `open-file` events, not arguments.)
    if (argv.length > 1) {
      return usageError(`unexpected argument '${argv[1] ?? ''}' after '${first}'.`)
    }
    return {
      kind: 'open-project',
      projectPath: environment.path.dirname(candidatePath),
    } satisfies TopLevelCliRoute
  }
  if (looksLikePath(first, environment)) return usageError(`no such directory: '${first}'.`)
  return usageError(unknownCommand(first))
}

/**
 * Decide what one OpenWaggle invocation does. Only the first application argument selects
 * a route: later tokens belong to the selected command and are never scanned.
 */
export function routeTopLevelCli(argv: readonly string[], environment: TopLevelCliEnvironment) {
  const [first] = argv
  if (first === undefined) return { kind: 'gui' } satisfies TopLevelCliRoute
  // `openwaggle "$UNSET"` must not quietly open the working directory.
  if (first.trim() === '') return usageError('empty argument.')
  if (INTERNAL_COMMANDS.has(first)) return { kind: 'delegate', argv } satisfies TopLevelCliRoute
  if (isGroup(first)) return routeGroup(first, argv)
  if (isCommand(first)) {
    return { kind: 'command', command: first, argv: argv.slice(1) } satisfies TopLevelCliRoute
  }
  // A renamed group is refused before a same-named folder can open; `./sessions` still opens it.
  const renamed = renamedGroupRoute(argv)
  if (renamed) return renamed
  if (HELP_TOKENS.has(first)) return routeHelp(argv)
  if (VERSION_TOKENS.has(first)) {
    return (
      argv.length === 1
        ? { kind: 'version' }
        : { kind: 'usage-error', message: `${first} does not accept arguments.` }
    ) satisfies TopLevelCliRoute
  }
  if (first.startsWith('-')) return routeOption(first, argv, environment)
  return routeSessionLinkLaunch(argv) ?? routeWord(first, argv, environment)
}
