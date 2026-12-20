import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Typed scripts that tests start by path in a child process or a worker, with their values as
 * arguments, environment or `workerData`, never as source text (.agents/standards.md, Electron
 * runtime). The ones named here live in tests/fixtures/ and are typechecked with
 * tsconfig.node.json; Bun and Node 24 strip their types when they start them. Each script this
 * file names for a process or a worker is an `.mts` file, so Node reads it as a module without
 * warning on stderr about a package with no `type`. Two kinds are `.ts`: the Pi extensions
 * (`PI_EXTENSION`), which Pi loads itself, and the stand-ins in tests/fixtures/child-process/*.ts
 * that the scripts' tests start (scripts/test-support/child-process-fixtures.ts, typechecked with
 * tsconfig.scripts.json).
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
  /** `<folder>`: watches the folder natively, prints `watching` and returns with the watch open. */
  watchAndReturn: path.join(FIXTURES, 'child-process', 'watch-and-return.mts'),
  /** `<text>`: writes `ready`, waits for a line on stdin, then writes the text. */
  validatedHelper: path.join(FIXTURES, 'child-process', 'validated-helper.mts'),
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

/** Child processes of the Memory tests: tests/fixtures/memory/. */
export const MEMORY_SCRIPT = {
  /**
   * `<index file> <go file>`: once the go file appears, opens the vault index and prints `opened`
   * or the error. Run with Bun: the index's own imports name no extension.
   */
  openVaultIndex: path.join(FIXTURES, 'memory', 'open-vault-index.mts'),
} as const

/** Child processes of the Git tests: tests/fixtures/git/. */
export const GIT_SCRIPT = {
  /** `<common Git directory>`: takes its mutation lock, prints `held`, and holds it. */
  mutationLockHolder: path.join(FIXTURES, 'git', 'mutation-lock-holder.mts'),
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
  /** Fails the way Node does on a missing script: its error line, then its stack and properties. */
  moduleNotFound: path.join(FIXTURES, 'package-runner', 'module-not-found.mts'),
} as const

/**
 * What the stub stdio MCP server does (tests/fixtures/mcp-stdio-server/server.mts):
 *
 * - `whoami`: lists `whoami`, which answers the server's pid, with instructions.
 * - `whoami-ignoring-stdin-close`: the same, and only a process-group kill stops it.
 * - `union`: lists `find`, whose input schema is a root `anyOf`, and `screenshot`, which lists its
 *   defaulted `scale` as required (#586); a call answers its arguments.
 * - `search-and-app`: lists `search` and `show`, which opens an MCP App; a call answers `ok`.
 * - `count`: lists `count`, which answers how many calls reached the process.
 * - `environment`: a call answers the process's `TOKEN` and `OW_ONLY_IN_LOGIN_SHELL`.
 * - `stuck-after-first-listing`: lists once, then answers every request but a call with an error.
 * - `lists-b`: version 2 of a server that now lists `b`.
 * - `sampling`: `sample` asks the client to sample; `whoami` answers its pid, its parent's and
 *   how many times it was initialized. Only a process-group kill stops it.
 * - `silent`: never answers.
 * - `package-bin`: `ppid` answers its parent's pid, its arguments and the first folder on its PATH.
 *
 * With `MCP_FIXTURE_STARTS` set, the server appends `<pid> <parent pid>` to that file when it
 * starts.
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
  | 'package-bin'

const MCP_STDIO_SERVER = path.join(FIXTURES, 'mcp-stdio-server', 'server.mts')
const MCP_STDIO_LAUNCHER = path.join(FIXTURES, 'mcp-stdio-server', 'launcher.mts')

/**
 * The stub MCP server as an npm package's bin: copy `bin` under the package's bin name (it has no
 * type syntax, for a node_modules folder), and give the server process `environment(scenario)`.
 */
export const MCP_STDIO_SERVER_PACKAGE = {
  bin: path.join(FIXTURES, 'mcp-stdio-server', 'package-bin.mts'),
  environment: (scenario: McpStdioServerScenario) => ({
    MCP_FIXTURE_SERVER_MODULE: MCP_STDIO_SERVER,
    MCP_FIXTURE_SCENARIO: scenario,
  }),
}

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

/**
 * Pi extensions the tests install into a project, an agent directory or a Pi package:
 * tests/fixtures/pi-extensions/. Each reads its values, if it takes any, from the `.json` file
 * beside it, which `installScriptFixture` writes. `provider`, `throwingProvider` and
 * `commandPackage` have no type syntax, so they can be installed under `.js` names.
 */
export const PI_EXTENSION = {
  /** `{ providerId }`: registers an offline provider with one model. */
  provider: path.join(FIXTURES, 'pi-extensions', 'provider.ts'),
  /** Throws when Pi activates it. */
  throwingProvider: path.join(FIXTURES, 'pi-extensions', 'throwing-provider.ts'),
  /** `{ command }`: registers the command and drops custom messages from the context. */
  commandPackage: path.join(FIXTURES, 'pi-extensions', 'command-package.ts'),
  /** `{ baseUrl, sessionStartedFile }`: a backend and a virtual model routing to it. */
  qaRouter: path.join(FIXTURES, 'pi-extensions', 'qa-router.ts'),
  /** `{ file }`: writes the file when the agent ends. */
  formatOnEnd: path.join(FIXTURES, 'pi-extensions', 'format-on-end.ts'),
  /** Registers the `qa-hello` command. */
  qaCommand: path.join(FIXTURES, 'pi-extensions', 'qa-command.ts'),
  /** `{ log }`: logs forks and session starts. */
  forkProbe: path.join(FIXTURES, 'pi-extensions', 'fork-probe.ts'),
  /** Appends a `fork-probe` entry when a session starts from a fork. */
  forkAppend: path.join(FIXTURES, 'pi-extensions', 'fork-append.ts'),
  /** `{ log }`: logs session starts and shutdowns. */
  lifecycleProbe: path.join(FIXTURES, 'pi-extensions', 'lifecycle-probe.ts'),
} as const

/**
 * Copies a fixture module to `target`, creating its folder, and writes `values`, if any, as JSON
 * to the file beside it with the same name and a `.json` extension, where the module reads them.
 * Returns `target`.
 */
export async function installScriptFixture(source: string, target: string, values?: object) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
  if (values !== undefined) {
    const valuesFile = path.join(
      path.dirname(target),
      `${path.basename(target, path.extname(target))}.json`,
    )
    await fs.writeFile(valuesFile, JSON.stringify(values))
  }
  return target
}
