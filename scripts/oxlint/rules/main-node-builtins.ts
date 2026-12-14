import { builtinModules } from 'node:module'
import path from 'node:path'
import type { Context, ESTree, Rule } from '@oxlint/plugins'
import { isUnknownArray, moduleSpecifierOf, normalizedFilename } from '../ast-helpers.ts'

/**
 * The main process runs on Effect platform services (ADR 0083): FileSystem, Path, the child
 * process spawner, sockets, HTTP and streams come from `effect` and `@effect/platform-node`, and
 * the composition root chooses the runtime through its layers. A Node or Bun built-in module is
 * refused in every production file under `src/main/`, except the modules each owner below names,
 * inside that owner's folder. There is no per-line exception: a file that still needs a refused
 * module is listed in `scripts/main-node-builtin-pending.json`, a list that only shrinks and is
 * empty before PR 2a merges.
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
    modules: ['crypto', 'os', 'module', 'async_hooks'],
    reason:
      'No Effect service covers these: synchronous digests, HMAC, timingSafeEqual and the secret ' +
      "store's ciphers (crypto); home and temporary folders, host name, CPUs and EOL (os); " +
      'resolving installed packages and native addons (module); AsyncLocalStorage for Promise ' +
      'code an Effect context cannot follow (async_hooks).',
  },
  // The entries do not start Effect (ADR 0083): each module below is allowed for its own reason.
  {
    owners: ['src/main/adapters/process-entries/'],
    modules: ['worker_threads', 'module', 'crypto', 'os'],
    reason:
      'Worker and child-script entries are programs of their own, started by path with their ' +
      'values as data, that load no library so they start fast (#537); a person may run one ' +
      'under their own Node. They read their job from workerData and load native addons and ' +
      'packages by path (worker_threads, module), hash and name what they make (crypto), and ' +
      'read the home and temporary folders (os).',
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
      "The embedding child's launcher forks it with an IPC channel, which ChildProcessSpawner " +
      'does not offer.',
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
    owners: ['src/main/adapters/extension-egress/'],
    modules: [
      'async_hooks',
      'child_process',
      'cluster',
      'dgram',
      'dns',
      'dns/promises',
      'events',
      'http',
      'http2',
      'https',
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

export const PENDING_LIST_FILE = 'scripts/main-node-builtin-pending.json'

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

/** Production code under src/main; tests build their fixtures on the real disk (ADR 0083). */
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

function pendingFiles(context: Context) {
  const option: unknown = context.options[0]
  const entries =
    typeof option === 'object' && option !== null && 'pendingFiles' in option
      ? option.pendingFiles
      : undefined
  if (!isUnknownArray(entries)) return new Set<string>()
  return new Set(entries.filter((entry): entry is string => typeof entry === 'string'))
}

/** `process.getBuiltinModule('fs')` names a module as an import does. */
function getBuiltinModuleSpecifier(node: ESTree.CallExpression) {
  const { callee, arguments: args } = node
  if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return null
  if (callee.property.name !== GET_BUILTIN_MODULE) return null
  const first = args.at(0)
  return first?.type === 'Literal' && typeof first.value === 'string' ? first.value : null
}

function specifierOf(node: ESTree.Node) {
  if (node.type === 'CallExpression') {
    return getBuiltinModuleSpecifier(node) ?? moduleSpecifierOf(node)
  }
  return moduleSpecifierOf(node)
}

interface Finding {
  readonly node: ESTree.Node
  readonly moduleName: string
  readonly reason: string
}

export const mainNodeBuiltinsRule: Rule = {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: { pendingFiles: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      builtinOutsideOwner: 'Built-in module {{moduleName}} in src/main: {{reason}}',
      stalePending: `This file imports no refused Node built-in any more. Remove it from ${PENDING_LIST_FILE}.`,
    },
  },
  create(context) {
    const projectPath = toProjectPath(context.filename)
    if (!isCoveredFile(projectPath)) return {}
    const pending = pendingFiles(context).has(projectPath)
    const findings: Finding[] = []

    function checkReference(node: ESTree.Node) {
      const specifier = specifierOf(node)
      const moduleName = specifier === null ? null : builtinModuleName(specifier)
      if (moduleName === null) return
      const reason = mainNodeBuiltinReason(moduleName, projectPath)
      if (reason !== null) findings.push({ node, moduleName, reason })
    }

    return {
      CallExpression: checkReference,
      ExportAllDeclaration: checkReference,
      ExportNamedDeclaration: checkReference,
      ImportDeclaration: checkReference,
      ImportExpression: checkReference,
      TSImportType: checkReference,
      'Program:exit'() {
        if (pending) {
          if (findings.length === 0) {
            context.report({ loc: { line: 1, column: 0 }, messageId: 'stalePending' })
          }
          return
        }
        for (const { node, moduleName, reason } of findings) {
          context.report({
            node,
            messageId: 'builtinOutsideOwner',
            data: { moduleName, reason },
          })
        }
      },
    }
  },
}
