import fs from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { type Node, parseSync } from 'oxc-parser'
import {
  SERVER_CLI_PEER_PACKAGES,
  SERVER_CLI_PEER_SOURCES,
  type ServerCliPeer,
} from '../server-cli-module-file'
import {
  type RequireNames,
  requireNames,
  requireUse,
} from './server-cli-peer-requires.test-support'
import {
  dynamicLoad,
  importAlias,
  keyName,
  type ModuleLoad,
  namespaceReads,
  type Place,
  statementLoad,
  walk,
} from './server-cli-peer-syntax.test-support'

/**
 * The packages, beyond its peers and Node's built-in modules, that the module may bundle into
 * itself: none today. The walker does not follow a package, so one could read a peer through its
 * own imports, and a bundled second copy of a package the main bundle also loads holds separate
 * state. A new one is a decision to name here, after reading what it imports.
 */
const BUNDLED_PACKAGES: readonly string[] = []

function isPeer(value: string): value is ServerCliPeer {
  return SERVER_CLI_PEER_PACKAGES.some((peer) => peer === value) || isPeerSource(value)
}

export function isPeerSource(value: string) {
  return SERVER_CLI_PEER_SOURCES.some((peer) => peer === value)
}

/** File extensions a relative specifier may carry that the walker does not map to a source. */
const UNMAPPED_EXTENSIONS = new Set([
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.tsx',
  '.json',
])

/** Why the walker cannot resolve `specifier`, or `undefined` when it can. */
function unresolvable(specifier: string) {
  if (specifier.startsWith('@/')) return 'a path alias the walker does not resolve'
  if (!specifier.startsWith('.') && !specifier.startsWith('@shared/')) return undefined
  const extension = path.posix.extname(specifier)
  if (!UNMAPPED_EXTENSIONS.has(extension)) return undefined
  return `a ${extension} specifier the walker does not map to its source`
}

/** The repository path a relative import of `file` resolves to, or a package's specifier. */
function resolveImport(file: string, specifier: string) {
  if (specifier.startsWith('@shared/')) return `src/shared/${specifier.slice('@shared/'.length)}.ts`
  if (!specifier.startsWith('.')) return specifier
  const resolved = path.posix.join(path.posix.dirname(file), specifier)
  return resolved.endsWith('.ts') ? resolved : `${resolved}.ts`
}

/** What one source reads, filled in as the walker meets each node. */
interface SourceReader {
  readonly file: string
  readonly source: string
  readonly members: Map<ServerCliPeer, Set<string>>
  readonly follows: string[]
  readonly unsupported: string[]
  /** The local names of the peer namespaces the source imports. */
  readonly namespaces: Map<string, ServerCliPeer>
  readonly requireNames: RequireNames
}

function fail(reader: SourceReader, node: Node, what: string) {
  const line = reader.source.slice(0, node.start).split('\n').length
  const text = reader.source.slice(node.start, node.end)
  reader.unsupported.push(`${reader.file}:${String(line)}: ${what}: ${text}`)
}

function read(reader: SourceReader, peer: ServerCliPeer, names: readonly string[]) {
  reader.members.set(peer, new Set([...(reader.members.get(peer) ?? []), ...names]))
}

/** A module the source loads: a source to walk, a peer whose members it reads, or a package. */
function load(reader: SourceReader, { node, specifier, names, namespaces }: ModuleLoad) {
  const problem = unresolvable(specifier)
  if (problem !== undefined) {
    fail(reader, node, problem)
    return
  }
  const target = resolveImport(reader.file, specifier)
  if (isPeer(target)) {
    for (const local of namespaces) reader.namespaces.set(local, target)
    if (names === undefined) fail(reader, node, 'a peer loaded whole')
    else read(reader, target, names)
    return
  }
  if (target.startsWith('src/')) {
    reader.follows.push(target)
    return
  }
  if (!isBuiltin(target) && !BUNDLED_PACKAGES.includes(target)) {
    fail(reader, node, 'a package the module would bundle, which the walker does not follow')
  }
}

/** `import x = require('m')` loads `m`; `import x = ns.member` reads `member` of a peer. */
function readImportAlias(reader: SourceReader, node: Node) {
  if (node.type !== 'TSImportEqualsDeclaration') return
  const alias = importAlias(node)
  if (alias?.load !== undefined) load(reader, alias.load)
  const peer = alias?.namespace === undefined ? undefined : reader.namespaces.get(alias.namespace)
  if (peer !== undefined && alias?.member !== undefined) read(reader, peer, [alias.member])
}

/** A `require` of a peer or a source, which the walker does not read the members of. */
function readRequire(reader: SourceReader, node: Node, place: Place | undefined) {
  const use = requireUse(node, place, reader.requireNames)
  if (use === undefined) return
  if ('fail' in use) {
    fail(reader, node, use.fail)
    return
  }
  const specifier = use.load
  const target = resolveImport(reader.file, specifier)
  if (isPeer(target) || target.startsWith('src/')) {
    fail(reader, node, 'a require the walker cannot read')
    return
  }
  load(reader, { node, specifier, names: undefined, namespaces: [] })
}

/** A node that loads a module or reads a peer namespace's members. */
function readNode(reader: SourceReader, node: Node, place: Place | undefined) {
  if (node.type === 'ImportExpression') {
    const loaded = dynamicLoad(node)
    if (loaded === undefined) fail(reader, node, 'an import the walker cannot resolve')
    else load(reader, loaded)
  }
  readImportAlias(reader, node)
  readRequire(reader, node, place)
  if (node.type === 'ExportSpecifier' && place?.parent.type === 'ExportNamedDeclaration') {
    const local = keyName(node.local, false) ?? ''
    if (place.parent.source === null && reader.namespaces.has(local)) {
      fail(reader, node, 'a peer re-exported')
    }
  }
  const peer = node.type === 'Identifier' ? reader.namespaces.get(node.name) : undefined
  if (peer === undefined) return
  const names = namespaceReads(place)
  if (names === undefined) fail(reader, place?.parent ?? node, 'a peer namespace read whole')
  else read(reader, peer, names)
}

/**
 * What `source`, at repository path `file`, reads of each peer and which repository sources it
 * loads. A read the walker cannot name the members of, such as a peer namespace passed on whole,
 * `export *` from a peer, a computed key or a `require` of a peer or a source, lands in
 * `unsupported`, as do a `require` it cannot follow, a specifier it cannot resolve, and a package
 * the module would bundle without the walker following it.
 */
export function readsOf(file: string, source: string) {
  const { program, errors } = parseSync(file, source)
  const reader: SourceReader = {
    file,
    source,
    members: new Map(),
    follows: [],
    unsupported: [],
    namespaces: new Map(),
    requireNames: requireNames(program),
  }
  for (const error of errors) reader.unsupported.push(`${file}: ${error.message}`)
  for (const statement of program.body) {
    const loaded = statementLoad(statement)
    if (loaded !== undefined) load(reader, loaded)
  }
  walk(program, (node, place) => readNode(reader, node, place))
  const { members, follows, unsupported } = reader
  return { members, follows, unsupported }
}

/** Why the source at `file` cannot be read, when it is a directory or does not exist. */
async function missingSource(root: string, file: string) {
  const exists = await fs.stat(path.join(root, file)).then(
    (stat) => stat.isFile(),
    () => false,
  )
  if (exists) return undefined
  const directory = file.replace(/\.ts$/u, '')
  const isDirectory = await fs.stat(path.join(root, directory)).then(
    (stat) => stat.isDirectory(),
    () => false,
  )
  if (isDirectory) return `${directory} as a directory, which the walker does not resolve`
  return `${file}, which does not exist`
}

/**
 * Each peer the sources reached from `entry` read, with the members they read of it, every
 * source walked, and every read the walker cannot name the members of. Paths are repository
 * paths under `root`.
 */
export async function peerMembersUsed(root: string, entry: string) {
  const used = new Map<ServerCliPeer, Set<string>>()
  const pending = [entry]
  const seen = new Set<string>()
  const unsupported: string[] = []
  const importers = new Map<string, string>()
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    const missing = await missingSource(root, file)
    if (missing !== undefined) {
      unsupported.push(`${importers.get(file) ?? file}: imports ${missing}`)
      continue
    }
    const reads = readsOf(file, await fs.readFile(path.join(root, file), 'utf8'))
    for (const follow of reads.follows) if (!importers.has(follow)) importers.set(follow, file)
    pending.push(...reads.follows)
    unsupported.push(...reads.unsupported)
    for (const [peer, members] of reads.members) {
      used.set(peer, new Set([...(used.get(peer) ?? []), ...members]))
    }
  }
  return { used, sources: [...seen], unsupported }
}
