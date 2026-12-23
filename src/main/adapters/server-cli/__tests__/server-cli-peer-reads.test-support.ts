import fs from 'node:fs/promises'
import path from 'node:path'
import {
  type Directive,
  type Node,
  type ObjectPattern,
  parseSync,
  type Statement,
  visitorKeys,
} from 'oxc-parser'
import {
  SERVER_CLI_PEER_PACKAGES,
  SERVER_CLI_PEER_SOURCES,
  type ServerCliPeer,
} from '../server-cli-module-file'

/** Parents under which a namespace's name reads no runtime member: bindings, exports and types. */
const NOT_A_READ = new Set([
  'ImportSpecifier',
  'ImportDefaultSpecifier',
  'ImportNamespaceSpecifier',
  'ExportSpecifier',
  'TSQualifiedName',
  'TSTypeQuery',
  'TSTypeReference',
])

/** Where a node sits: its parent, and the parent's key that holds it. */
interface Place {
  readonly parent: Node
  readonly key: string
}

/**
 * A module a source loads: the members it reads of it (`undefined` when it takes the module
 * whole, as `export *` does) and the local names it binds the module's namespace to.
 */
interface ModuleLoad {
  readonly node: Node
  readonly specifier: string
  readonly names: readonly string[] | undefined
  readonly namespaces: readonly string[]
}

function isPeer(value: string): value is ServerCliPeer {
  return SERVER_CLI_PEER_PACKAGES.some((peer) => peer === value) || isPeerSource(value)
}

export function isPeerSource(value: string) {
  return SERVER_CLI_PEER_SOURCES.some((peer) => peer === value)
}

/** The repository path a relative import of `file` resolves to, or a package's specifier. */
function resolveImport(file: string, specifier: string) {
  if (specifier.startsWith('@shared/')) return `src/shared/${specifier.slice('@shared/'.length)}.ts`
  if (!specifier.startsWith('.')) return specifier
  const resolved = path.posix.join(path.posix.dirname(file), specifier)
  return resolved.endsWith('.ts') ? resolved : `${resolved}.ts`
}

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    value.type in visitorKeys
  )
}

/** Calls `onNode` for `node` and every node under it, with where each one sits. */
function walk(node: Node, onNode: (node: Node, place: Place | undefined) => void, place?: Place) {
  onNode(node, place)
  for (const key of visitorKeys[node.type] ?? []) {
    const child: unknown = Reflect.get(node, key)
    for (const value of Array.isArray(child) ? child : [child]) {
      if (isNode(value)) walk(value, onNode, { parent: node, key })
    }
  }
}

/** The name a property key or a module export name gives, when it is written out. */
function keyName(key: Node, computed: boolean) {
  if (key.type === 'Literal') return typeof key.value === 'string' ? key.value : undefined
  return !computed && key.type === 'Identifier' ? key.name : undefined
}

/** The keys a destructuring pattern reads, or `undefined` when it does not name them all. */
function patternKeys(pattern: ObjectPattern) {
  const keys: string[] = []
  for (const property of pattern.properties) {
    const name = property.type === 'Property' ? keyName(property.key, property.computed) : undefined
    if (name === undefined) return undefined
    keys.push(name)
  }
  return keys
}

/**
 * The members a namespace's name reads where it sits: none for a binding or a type, the member
 * of `ns.member`, `ns['member']` or `const { member } = ns`, or `undefined` when the code reads
 * members the walker cannot name, as `fn(ns)` and `ns[key]` do.
 */
function namespaceReads(place: Place | undefined) {
  if (place === undefined) return undefined
  const { parent, key } = place
  if (NOT_A_READ.has(parent.type)) return []
  if (parent.type === 'MemberExpression') {
    if (key !== 'object') return parent.computed ? undefined : []
    const member = keyName(parent.property, parent.computed)
    return member === undefined ? undefined : [member]
  }
  if (parent.type === 'Property' && key === 'key' && !parent.computed) return []
  if (
    parent.type === 'VariableDeclarator' &&
    key === 'init' &&
    parent.id.type === 'ObjectPattern'
  ) {
    return patternKeys(parent.id)
  }
  return undefined
}

/** The runtime module a top-level import or export statement loads, if it loads one. */
function statementLoad(statement: Directive | Statement) {
  if (statement.type === 'ImportDeclaration' && statement.importKind !== 'type') {
    const runtime = statement.specifiers.filter(
      (specifier) => specifier.type !== 'ImportSpecifier' || specifier.importKind !== 'type',
    )
    if (statement.specifiers.length > 0 && runtime.length === 0) return undefined
    return {
      node: statement,
      specifier: statement.source.value,
      names: runtime.flatMap((specifier) => {
        if (specifier.type === 'ImportSpecifier') return [keyName(specifier.imported, false) ?? '']
        return specifier.type === 'ImportDefaultSpecifier' ? ['default'] : []
      }),
      namespaces: runtime.flatMap((specifier) =>
        specifier.type === 'ImportNamespaceSpecifier' ? [specifier.local.name] : [],
      ),
    } satisfies ModuleLoad
  }
  if (statement.type === 'ExportNamedDeclaration' && statement.source !== null) {
    const runtime = statement.specifiers.filter((specifier) => specifier.exportKind !== 'type')
    if (statement.exportKind === 'type' || runtime.length === 0) return undefined
    const names = runtime.map((specifier) => keyName(specifier.local, false) ?? '')
    return {
      node: statement,
      specifier: statement.source.value,
      names,
      namespaces: [],
    } satisfies ModuleLoad
  }
  if (statement.type === 'ExportAllDeclaration' && statement.exportKind !== 'type') {
    return {
      node: statement,
      specifier: statement.source.value,
      names: undefined,
      namespaces: [],
    } satisfies ModuleLoad
  }
  return undefined
}

/** A literal `import()` as a load of the whole module, or `undefined` for a computed one. */
function dynamicLoad(node: Node) {
  if (node.type !== 'ImportExpression' || node.source.type !== 'Literal') return undefined
  const specifier = node.source.value
  if (typeof specifier !== 'string') return undefined
  return { node, specifier, names: undefined, namespaces: [] } satisfies ModuleLoad
}

/**
 * What `source`, at repository path `file`, reads of each peer and which repository sources it
 * loads. A read the walker cannot name the members of, such as a peer namespace passed on whole,
 * `export *` from a peer or a computed key, lands in `unsupported`.
 */
export function readsOf(file: string, source: string) {
  const members = new Map<ServerCliPeer, Set<string>>()
  const follows: string[] = []
  const unsupported: string[] = []
  const namespaces = new Map<string, ServerCliPeer>()
  const fail = (node: Node, what: string) => {
    const line = source.slice(0, node.start).split('\n').length
    unsupported.push(`${file}:${String(line)}: ${what}: ${source.slice(node.start, node.end)}`)
  }
  const read = (peer: ServerCliPeer, names: readonly string[]) => {
    members.set(peer, new Set([...(members.get(peer) ?? []), ...names]))
  }
  const load = ({ node, specifier, names, namespaces: locals }: ModuleLoad) => {
    const target = resolveImport(file, specifier)
    if (!isPeer(target)) {
      if (target.startsWith('src/')) follows.push(target)
      return
    }
    for (const local of locals) namespaces.set(local, target)
    if (names === undefined) fail(node, 'a peer loaded whole')
    else read(target, names)
  }

  const { program, errors } = parseSync(file, source)
  for (const error of errors) unsupported.push(`${file}: ${error.message}`)
  for (const statement of program.body) {
    const loaded = statementLoad(statement)
    if (loaded !== undefined) load(loaded)
  }
  walk(program, (node, place) => {
    if (node.type === 'ImportExpression') {
      const loaded = dynamicLoad(node)
      if (loaded === undefined) fail(node, 'an import the walker cannot resolve')
      else load(loaded)
    }
    if (node.type === 'ExportSpecifier' && place?.parent.type === 'ExportNamedDeclaration') {
      const local = keyName(node.local, false) ?? ''
      if (place.parent.source === null && namespaces.has(local)) fail(node, 'a peer re-exported')
    }
    const peer = node.type === 'Identifier' ? namespaces.get(node.name) : undefined
    if (peer === undefined) return
    const names = namespaceReads(place)
    if (names === undefined) fail(place?.parent ?? node, 'a peer namespace read whole')
    else read(peer, names)
  })
  return { members, follows, unsupported }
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
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    const reads = readsOf(file, await fs.readFile(path.join(root, file), 'utf8'))
    pending.push(...reads.follows)
    unsupported.push(...reads.unsupported)
    for (const [peer, members] of reads.members) {
      used.set(peer, new Set([...(used.get(peer) ?? []), ...members]))
    }
  }
  return { used, sources: [...seen], unsupported }
}
