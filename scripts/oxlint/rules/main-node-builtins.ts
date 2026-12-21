import { builtinModules } from 'node:module'
import path from 'node:path'
import type { ESTree, Rule } from '@oxlint/plugins'
import { moduleSpecifierOf, normalizedFilename } from '../ast-helpers.ts'

/**
 * The main process runs on Effect platform services (ADR 0089): FileSystem, Path, the child
 * process spawner, sockets, HTTP and streams come from `effect` and `@effect/platform-node`, and
 * the composition root chooses the runtime through its layers. A Node or Bun built-in module is
 * refused in every production file under `src/main/`, except the modules each owner below names,
 * inside that owner's folder. There is no per-line exception and no list of files waiting to
 * move: a file that needs a refused module moves into the owner folder whose reason covers it.
 */
interface BuiltinOwner {
  /** Folders (ending in `/`) or files that may import the modules. */
  readonly owners: readonly string[]
  readonly modules: readonly string[]
  readonly reason: string
}

export const NODE_BUILTIN_OWNERS: readonly BuiltinOwner[] = [
  {
    owners: ['src/main/adapters/platform/'],
    modules: ['crypto', 'os', 'module', 'async_hooks', 'diagnostics_channel'],
    reason:
      'No Effect service covers these: synchronous digests, HMAC, timingSafeEqual and the secret ' +
      "store's ciphers (crypto); home and temporary folders, host name, CPUs and EOL (os); " +
      'resolving installed packages and native addons (module); AsyncLocalStorage for Promise ' +
      'code an Effect context cannot follow (async_hooks); the child processes a library such ' +
      "as Pi starts, from Node's child_process channel (diagnostics_channel).",
  },
  // The entries do not start Effect (ADR 0089): each module below is allowed for its own reason.
  {
    owners: ['src/main/adapters/process-entries/'],
    modules: ['worker_threads', 'module', 'crypto'],
    reason:
      'Worker and child-script entries are programs of their own, started by path with their ' +
      'values as data, that load no library so they start fast (#537); a person may run one ' +
      'under their own Node. They read their job from workerData and load native addons and ' +
      'packages by path (worker_threads, module), and hash and name what they make (crypto).',
  },
  {
    owners: ['src/main/adapters/process-entries/'],
    modules: ['fs', 'fs/promises'],
    reason:
      "An entry reads and writes its job's files without the Effect runtime it does not load, " +
      'and stays runnable under a Node a person brings.',
  },
  {
    owners: ['src/main/adapters/process-entries/'],
    modules: ['path'],
    reason:
      'An entry resolves the paths its job names (its own file, the addon beside the bundle) ' +
      'without loading Effect for Path.',
  },
  {
    owners: ['src/main/adapters/process-entries/'],
    modules: ['child_process'],
    reason:
      'The child-script launcher starts each child entry through the shell script runtime: the ' +
      "embedding child's IPC channel with advanced serialization is not something " +
      'ChildProcessSpawner offers, and the bound helpers share the launcher.',
  },
  {
    owners: ['src/main/boot.ts', 'src/main/boot/'],
    modules: ['fs', 'fs/promises', 'path', 'os', 'module', 'child_process'],
    reason:
      'The boot shim runs before the main bundle and Effect load: it enables the compile cache ' +
      "and prelaunches the desktop app's Session Host, and importing Effect there costs every " +
      'launch (.agents/memory/performance.md).',
  },
  {
    owners: ['src/main/adapters/protected-files/'],
    modules: ['fs', 'fs/promises'],
    reason:
      'Security: open flags, descriptors and stat fields FileSystem does not express. A ' +
      'directory pinned with O_DIRECTORY | O_NOFOLLOW, a file opened O_NOFOLLOW | O_NONBLOCK, a ' +
      'file created O_CREAT | O_EXCL | O_NOFOLLOW whose descriptor outlives its name, a ' +
      "descriptor handed to a child's stdio or to a stream that takes it over, a directory read " +
      'up to a bound, and the change and birth times that tell one version of a file from the ' +
      'next.',
  },
  {
    owners: ['src/main/adapters/terminal-io/'],
    modules: ['tty', 'readline/promises', 'stream'],
    reason:
      "Effect's Terminal and Stdio know only process.stdin and stdout and read a line in cooked " +
      'mode, where Ctrl-C is a process signal. A command tells whether a descriptor is a ' +
      'terminal (tty), asks on the controlling terminal through tty streams that close cleanly ' +
      'where a file read of /dev/tty holds the process, reads a line in raw mode where Ctrl-C ' +
      "is a keypress (readline/promises), and hands the MCP SDK's stdio transport the Writable it takes " +
      '(stream).',
  },
  {
    owners: ['src/main/adapters/file-watching/'],
    modules: ['fs'],
    reason:
      "The operating system's file watcher through fs.watch, and nothing else of fs: Effect's " +
      "FileSystem.watch drops the event without a file name that is libuv's buffer overflow " +
      'signal on Windows, and has no persistent: false.',
  },
  {
    owners: ['src/main/adapters/exit-writes/'],
    modules: ['fs'],
    reason:
      'Durable synchronous writes that must land before returning or at exit: a process ' +
      "'exit' listener, or one the app runs as it quits, cannot wait for an asynchronous " +
      'operation, a change that must be on disk before its call returns (the Usage statistics ' +
      'Setting turned off, ADR 0045) cannot either, and FileSystem has no synchronous one. It ' +
      'replaces a file durably (mkdir, open, write, fsync, rename) or removes one; every other ' +
      'read and write goes through FileSystem.',
  },
  {
    owners: ['src/main/adapters/http-server/'],
    modules: ['http'],
    reason:
      "Effect's NodeHttpServer takes the Node server it serves as a LazyArg<http.Server>, so " +
      "the server factory imports node:http; the MCP SDK's Node handler reads Node's request " +
      'and response types.',
  },
  {
    owners: ['src/main/adapters/extension-egress/'],
    modules: [
      'async_hooks',
      'child_process',
      'cluster',
      'dgram',
      'dns',
      'events',
      'http',
      'http2',
      'module',
      'net',
      'tls',
      'worker_threads',
    ],
    reason:
      "The trusted extension egress guard patches Node's own network and process modules so " +
      'extension code cannot reach the network around it; it has to import what it guards.',
  },
  {
    owners: ['src/main/adapters/pi-sync-hooks/'],
    modules: ['fs'],
    reason:
      "Pi's synchronous hooks (a SettingsStorage, extensionsOverride, /mcp's config edit) use " +
      'their answer before they await anything, and FileSystem has no synchronous operation. ' +
      'It holds readTextFileSync, readTextFileIfPresentSync, pathExistsSync, entryKindSync, ' +
      'realPathSync and writeFileAtomicallySync; other hook code goes through FileSystem.',
  },
  {
    owners: ['src/main/browser-import/'],
    modules: ['sqlite'],
    reason:
      "Browser import reads other browsers' cookie databases with node:sqlite, never the Host " +
      'database (scripts/standards/sqlite-library.ts).',
  },
]

/** What to use instead of each refused module. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  fs: 'FileSystem from effect/FileSystem',
  'fs/promises': 'FileSystem from effect/FileSystem',
  path: 'Path from effect/Path (platformPath() outside an Effect)',
  child_process: 'ChildProcess and ChildProcessSpawner from effect/process',
  net: 'Socket and SocketServer from effect/socket (NodeSocket, NodeSocketServer)',
  tls: 'NodeSocket.makeTls and NodeSocketServer.makeTls',
  http: 'HttpServer and HttpClient from effect/http (NodeHttpServer, NodeHttpClient)',
  https: 'HttpClient from effect/http',
  http2: 'HttpServer from effect/http (NodeHttpServer)',
  stream: 'Stream and Sink from effect (NodeStream, NodeSink at a library boundary)',
  'stream/promises': 'Stream and Sink from effect (NodeStream, NodeSink at a library boundary)',
  readline: 'Stream.splitLines, or Terminal from effect/Terminal',
  'readline/promises': 'Terminal from effect/Terminal',
  string_decoder: 'Stream.decodeText or TextDecoder',
  timers: 'Effect.sleep, Effect.yieldNow, Clock or Schedule',
  'timers/promises': 'Effect.sleep, Clock or Schedule',
  events: 'PubSub, Queue or Stream',
  url: 'Path.fromFileUrl and Path.toFileUrl, or the global URL',
  util: 'Effect (in place of promisify), Inspectable or Formatter',
  buffer: 'Uint8Array, TextEncoder and TextDecoder, or effect/encoding',
  tty: 'Terminal and Stdio from effect',
  dns: 'Dns from effect/net (NodeDns)',
  'dns/promises': 'Dns from effect/net (NodeDns)',
  dgram: 'DatagramSocket from effect/socket (NodeDatagramSocket)',
  crypto:
    'globalThis.crypto.randomUUID(), effect/crypto in Effect code, or, in synchronous code, ' +
    'src/main/adapters/platform/hashing.ts and random.ts',
  os: 'src/main/adapters/platform/platform-info.ts',
  module: 'src/main/adapters/platform/package-resolution.ts',
  async_hooks: 'src/main/adapters/platform/async-context.ts',
  worker_threads: 'effect/workers, or src/main/adapters/process-entries/',
  sqlite: "the Host's better-sqlite3 connection (memory: session-host)",
}

/** Bun lists npm packages it ships among its built-ins; they are packages here. */
const NOT_BUILTINS = new Set(['undici', 'ws'])
const BUILTIN_NAMES = new Set(
  builtinModules.filter((name) => !name.startsWith('_') && !NOT_BUILTINS.has(name)),
)
const NODE_PREFIX = 'node:'
const BUN_MODULE = /^bun(?::|$)/u
const GET_BUILTIN_MODULE = 'getBuiltinModule'

/** The built-in module a specifier names, without its `node:` prefix, or null for a package. */
export function builtinModuleName(specifier: string) {
  if (specifier.startsWith(NODE_PREFIX)) return specifier.slice(NODE_PREFIX.length)
  if (BUN_MODULE.test(specifier)) return specifier
  return BUILTIN_NAMES.has(specifier) ? specifier : null
}

/** The repository-relative path; lint runs from the repository root. */
function toProjectPath(filename: string) {
  const relative = path.isAbsolute(filename) ? path.relative(process.cwd(), filename) : filename
  const normalized = normalizedFilename(relative)
  if (normalized.startsWith('src/')) return normalized
  const srcIndex = normalized.indexOf('/src/')
  return srcIndex === -1 ? normalized : normalized.slice(srcIndex + 1)
}

const TEST_PATH = /\/__tests__\/|\/test-support\/|[.-]test-support\.tsx?$|\.test\.tsx?$/u

/** Production code under src/main; tests build their fixtures on the real disk (ADR 0089). */
export function isCoveredFile(projectPath: string) {
  return projectPath.startsWith('src/main/') && !TEST_PATH.test(projectPath)
}

function isOwnedBy(projectPath: string, owner: string) {
  return owner.endsWith('/') ? projectPath.startsWith(owner) : projectPath === owner
}

/** Why `moduleName` may not be imported from `projectPath`, or null when it may. */
export function mainNodeBuiltinReason(moduleName: string, projectPath: string) {
  const owners = NODE_BUILTIN_OWNERS.filter((owner) => owner.modules.includes(moduleName))
  if (owners.some((owner) => owner.owners.some((folder) => isOwnedBy(projectPath, folder)))) {
    return null
  }
  const replacement = REPLACEMENTS[moduleName] ?? 'an Effect platform service'
  return `use ${replacement}.`
}

/** A `getBuiltinModule` name worked out at run time, which no owner table can allow. */
const COMPUTED = Symbol('computed')

/**
 * Whether `node` calls `getBuiltinModule`: `process.getBuiltinModule(…)`, the computed
 * `process['getBuiltinModule'](…)`, or the function taken out of `process`.
 */
function callsGetBuiltinModule(node: ESTree.CallExpression) {
  const { callee } = node
  if (callee.type === 'Identifier') return callee.name === GET_BUILTIN_MODULE
  if (callee.type !== 'MemberExpression') return false
  const { property } = callee
  if (property.type === 'Identifier' && !callee.computed) {
    return property.name === GET_BUILTIN_MODULE
  }
  return property.type === 'Literal' && property.value === GET_BUILTIN_MODULE
}

/**
 * The module a `getBuiltinModule` call names, as an import does: its string, `computed` when the
 * name is worked out at run time, or null for any other call.
 */
function getBuiltinModuleSpecifier(node: ESTree.CallExpression) {
  if (!callsGetBuiltinModule(node)) return null
  const first = node.arguments.at(0)
  if (first?.type === 'Literal' && typeof first.value === 'string') return first.value
  if (first?.type === 'TemplateLiteral' && first.expressions.length === 0) {
    return first.quasis.at(0)?.value.cooked ?? COMPUTED
  }
  return COMPUTED
}

function specifierOf(node: ESTree.Node) {
  if (node.type === 'CallExpression') {
    return getBuiltinModuleSpecifier(node) ?? moduleSpecifierOf(node)
  }
  return moduleSpecifierOf(node)
}

export const mainNodeBuiltinsRule: Rule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      builtinOutsideOwner: 'Built-in module {{moduleName}} in src/main: {{reason}}',
      builtinComputed:
        'Built-in module named at run time in src/main: getBuiltinModule takes a string ' +
        'literal, so the owner table (ADR 0089) can tell which module it is.',
    },
  },
  create(context) {
    const projectPath = toProjectPath(context.filename)
    if (!isCoveredFile(projectPath)) return {}

    function checkReference(node: ESTree.Node) {
      const specifier = specifierOf(node)
      if (specifier === COMPUTED) {
        context.report({ node, messageId: 'builtinComputed' })
        return
      }
      const moduleName = specifier === null ? null : builtinModuleName(specifier)
      if (moduleName === null) return
      const reason = mainNodeBuiltinReason(moduleName, projectPath)
      if (reason === null) return
      context.report({ node, messageId: 'builtinOutsideOwner', data: { moduleName, reason } })
    }

    return {
      CallExpression: checkReference,
      ExportAllDeclaration: checkReference,
      ExportNamedDeclaration: checkReference,
      ImportDeclaration: checkReference,
      ImportExpression: checkReference,
      TSImportType: checkReference,
    }
  },
}
