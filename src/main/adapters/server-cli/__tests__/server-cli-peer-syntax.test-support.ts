/**
 * The syntax the server CLI peer walker reads (`server-cli-peer-reads.test-support.ts`): where a
 * peer namespace's name sits, and the modules a statement or a call loads.
 */
import {
  type Directive,
  type Node,
  type ObjectPattern,
  type Statement,
  type TSImportEqualsDeclaration,
  visitorKeys,
} from 'oxc-parser'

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
export interface Place {
  readonly parent: Node
  readonly key: string
}

/**
 * A module a source loads: the members it reads of it (`undefined` when it takes the module
 * whole, as `export *` does) and the local names it binds the module's namespace to.
 */
export interface ModuleLoad {
  readonly node: Node
  readonly specifier: string
  readonly names: readonly string[] | undefined
  readonly namespaces: readonly string[]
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
export function walk(
  node: Node,
  onNode: (node: Node, place: Place | undefined) => void,
  place?: Place,
) {
  onNode(node, place)
  for (const key of visitorKeys[node.type] ?? []) {
    const child: unknown = Reflect.get(node, key)
    for (const value of Array.isArray(child) ? child : [child]) {
      if (isNode(value)) walk(value, onNode, { parent: node, key })
    }
  }
}

/** The name a property key or a module export name gives, when it is written out. */
export function keyName(key: Node, computed: boolean) {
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
export function namespaceReads(place: Place | undefined) {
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
export function statementLoad(statement: Directive | Statement) {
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
export function dynamicLoad(node: Node) {
  if (node.type !== 'ImportExpression' || node.source.type !== 'Literal') return undefined
  const specifier = node.source.value
  if (typeof specifier !== 'string') return undefined
  return { node, specifier, names: undefined, namespaces: [] } satisfies ModuleLoad
}

/**
 * The module an import alias loads (`import x = require('m')`), or the namespace and member it
 * reads (`import x = ns.member`). A type-only alias loads and reads nothing.
 */
export function importAlias(node: TSImportEqualsDeclaration) {
  if (node.importKind === 'type') return undefined
  const reference = node.moduleReference
  if (reference.type === 'TSExternalModuleReference') {
    const load = { node, specifier: reference.expression.value, names: undefined, namespaces: [] }
    return { load: load satisfies ModuleLoad }
  }
  if (reference.type !== 'TSQualifiedName') return undefined
  let innermost = reference
  while (innermost.left.type === 'TSQualifiedName') innermost = innermost.left
  if (innermost.left.type !== 'Identifier') return undefined
  return { namespace: innermost.left.name, member: innermost.right.name }
}

/**
 * The specifier a call loads through `require`, a `createRequire(…)` result, or a name in
 * `requires` that holds one.
 */
export function requiredSpecifier(node: Node, requires: ReadonlySet<string>) {
  if (node.type !== 'CallExpression') return undefined
  const [argument] = node.arguments
  if (argument?.type !== 'Literal' || typeof argument.value !== 'string') return undefined
  const { callee } = node
  const required =
    (callee.type === 'Identifier' && requires.has(callee.name)) || isCreateRequire(callee)
  return required ? argument.value : undefined
}

export function isCreateRequire(node: Node | null) {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'createRequire'
  )
}
