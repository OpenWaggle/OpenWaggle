import path from 'node:path'

/**
 * Typed scripts that tests start by path in a child process or a worker, with their values as
 * arguments, environment or `workerData`, never as source text (.agents/standards.md, Electron
 * runtime). They live in tests/fixtures/ and are typechecked with tsconfig.scripts.json; Bun and
 * Node 24 strip their types when they start them. Each is an `.mts` file, so Node reads it as a
 * module without warning on stderr about a package with no `type`.
 */
const FIXTURES = path.resolve(import.meta.dirname, '../../../tests/fixtures')

/** Small child processes: tests/fixtures/child-process/. */
export const CHILD_SCRIPT = {
  /** `<text> [exit code]`: writes the text to stdout and exits with the code (default 0). */
  print: path.join(FIXTURES, 'child-process', 'print.mts'),
  /** `<text> [exit code]`: writes the text to stderr and exits with the code (default 1). */
  fail: path.join(FIXTURES, 'child-process', 'fail.mts'),
  /** Prints its arguments as a JSON array. */
  printArguments: path.join(FIXTURES, 'child-process', 'print-arguments.mts'),
  /** `[line]`: prints the line, if any, then runs until it is stopped. */
  stayAlive: path.join(FIXTURES, 'child-process', 'stay-alive.mts'),
  /** `<file> <text>`: writes the text to the file, relative to its working directory. */
  writeFile: path.join(FIXTURES, 'child-process', 'write-file.mts'),
} as const

/** Child processes and workers of the Session Host tests: tests/fixtures/session-host/. */
export const SESSION_HOST_SCRIPT = {
  /** `<better-sqlite3 path> <database path>`: prints `acquired` or the SQLite error code. */
  writeLockProbe: path.join(FIXTURES, 'session-host', 'write-lock-probe.mts'),
  /** `<database path>`: takes Session Host ownership, prints `owned`, and holds it. */
  blockedOwner: path.join(FIXTURES, 'session-host', 'blocked-owner.mts'),
  /** Worker: commits Sessions while the cutover validates (`ConcurrentSessionWriterData`). */
  concurrentSessionWriter: path.join(FIXTURES, 'session-host', 'concurrent-session-writer.mts'),
} as const

/** The data the concurrent Session writer worker starts with. */
export interface ConcurrentSessionWriterData {
  readonly databasePath: string
  readonly betterSqlitePath: string
}

/** Stand-ins for a package runner's process tree: tests/fixtures/package-runner/. */
export const PACKAGE_RUNNER_SCRIPT = {
  /** `<pid file>`: starts a child that outlives it, writes the child's pid, and never answers. */
  hanging: path.join(FIXTURES, 'package-runner', 'hanging-runner.mts'),
  /** Fails the way npm 11 does on a `pkg>dep` override key, with its reason on stderr. */
  overrideWithoutName: path.join(FIXTURES, 'package-runner', 'override-without-name.mts'),
} as const

/**
 * What the stub stdio MCP server does (tests/fixtures/mcp-stdio-server/server.mts):
 *
 * - `whoami`: lists `whoami`, which answers the server's pid, with instructions.
 * - `whoami-ignoring-stdin-close`: the same, and only a process-group kill stops it.
 * - `union`: lists `find`, whose input schema is a root `anyOf`; a call answers its arguments.
 * - `search-and-app`: lists `search` and `show`, which opens an MCP App; a call answers `ok`.
 * - `count`: lists `count`, which answers how many calls reached the process.
 * - `environment`: a call answers the process's `TOKEN` and `OW_ONLY_IN_LOGIN_SHELL`.
 * - `stuck-after-first-listing`: lists once, then answers every request but a call with an error.
 * - `lists-b`: version 2 of a server that now lists `b`.
 * - `sampling`: `sample` asks the client to sample; `whoami` answers its pid, its parent's and
 *   how many times it was initialized. Only a process-group kill stops it.
 * - `silent`: never answers.
 *
 * With `MCP_FIXTURE_STARTS` set, the server appends its pid to that file when it starts.
 */
export type McpStdioServerScenario =
  | 'whoami'
  | 'whoami-ignoring-stdin-close'
  | 'union'
  | 'search-and-app'
  | 'count'
  | 'environment'
  | 'stuck-after-first-listing'
  | 'lists-b'
  | 'sampling'
  | 'silent'

const MCP_STDIO_SERVER = path.join(FIXTURES, 'mcp-stdio-server', 'server.mts')
const MCP_STDIO_LAUNCHER = path.join(FIXTURES, 'mcp-stdio-server', 'launcher.mts')

/** The arguments that start the stub MCP server with `process.execPath`. */
export function mcpStdioServerArgs(scenario: McpStdioServerScenario) {
  return [MCP_STDIO_SERVER, scenario]
}

/**
 * How the launcher in front of the server behaves (tests/fixtures/mcp-stdio-server/launcher.mts):
 *
 * - `wait`: shares its pipes with the server and waits for it, as `npx` does.
 * - `exit`: shares its pipes with the server and exits at once, as some wrappers do.
 * - `detach`: gives the server none of its pipes and exits once the server has written its pid to
 *   `MCP_FIXTURE_STARTS`.
 */
export type McpStdioLauncherMode = 'wait' | 'exit' | 'detach'

/** The arguments that start the stub MCP server behind a launcher with `process.execPath`. */
export function mcpStdioLauncherArgs(mode: McpStdioLauncherMode, scenario: McpStdioServerScenario) {
  return [MCP_STDIO_LAUNCHER, mode, scenario]
}
