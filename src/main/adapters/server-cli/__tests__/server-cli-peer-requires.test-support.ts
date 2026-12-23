/**
 * The `require` calls the server CLI peer walker meets (`server-cli-peer-reads.test-support.ts`):
 * `require`, `module.require`, and the functions `createRequire` from `node:module` returns. A
 * literal specifier is a load; any other use of one of them is a finding, since the walker cannot
 * tell what it loads.
 */
import type { Node, Program } from 'oxc-parser'
import { keyName, type Place, walk } from './server-cli-peer-syntax.test-support'

const NODE_MODULE = new Set(['node:module', 'module'])

/** Parents under which a name is a binding, an export name or a type, not a runtime use. */
const NOT_A_USE = new Set([
  'ImportSpecifier',
  'ImportDefaultSpecifier',
  'ImportNamespaceSpecifier',
  'ExportSpecifier',
  'TSQualifiedName',
  'TSTypeQuery',
  'TSTypeReference',
])

/** The local names a source loads modules through, outside `import`. */
export interface RequireNames {
  /** The names bound to `node:module`'s `createRequire`. */
  readonly createRequire: ReadonlySet<string>
  /** The names bound to `node:module` itself, which reach `createRequire` as a member. */
  readonly nodeModule: ReadonlySet<string>
  /** `require`, and each name bound to a `createRequire(…)` result. */
  readonly requires: ReadonlySet<string>
}

function isUse(place: Place | undefined) {
  if (place === undefined) return true
  const { parent, key } = place
  if (NOT_A_USE.has(parent.type)) return false
  if (parent.type === 'MemberExpression' && key === 'property') return parent.computed
  if (parent.type === 'Property' && key === 'key') return parent.computed
  return !(parent.type === 'VariableDeclarator' && key === 'id')
}

function isCallee(place: Place | undefined) {
  return place?.parent.type === 'CallExpression' && place.key === 'callee'
}

/** `object.member`, written out or with a literal key. */
function isMember(node: Node, object: (name: string) => boolean, member: string) {
  return (
    node.type === 'MemberExpression' &&
    node.object.type === 'Identifier' &&
    object(node.object.name) &&
    keyName(node.property, node.computed) === member
  )
}

function isCreateRequire(node: Node, names: RequireNames) {
  if (node.type === 'Identifier') return names.createRequire.has(node.name)
  return isMember(node, (name) => names.nodeModule.has(name), 'createRequire')
}

function isCreateRequireCall(node: Node | null, names: RequireNames) {
  return node?.type === 'CallExpression' && isCreateRequire(node.callee, names)
}

function isRequire(node: Node, names: RequireNames) {
  if (node.type === 'Identifier') return names.requires.has(node.name)
  return isMember(node, (name) => name === 'module', 'require')
}

/**
 * The names a program loads modules through. It reads every binding before the walk, so a
 * function declared above the `createRequire(…)` result it calls is still seen.
 */
export function requireNames(program: Program) {
  const createRequire = new Set<string>()
  const nodeModule = new Set<string>()
  const requires = new Set(['require'])
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue
    if (!NODE_MODULE.has(statement.source.value)) continue
    for (const specifier of statement.specifiers) {
      const imported =
        specifier.type === 'ImportSpecifier' ? keyName(specifier.imported, false) : undefined
      if (specifier.type !== 'ImportSpecifier') nodeModule.add(specifier.local.name)
      if (imported === 'createRequire') createRequire.add(specifier.local.name)
    }
  }
  const names = { createRequire, nodeModule, requires } satisfies RequireNames
  walk(program, (node) => {
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return
    if (isCreateRequireCall(node.init, names)) requires.add(node.id.name)
  })
  return names
}

/** A created require kept under a name or called at once, the two forms the walker follows. */
function isFollowedCreatedRequire(place: Place | undefined) {
  if (isCallee(place)) return true
  return place?.parent.type === 'VariableDeclarator' && place.parent.id.type === 'Identifier'
}

function isRequireCall(node: Node, names: RequireNames) {
  if (node.type !== 'CallExpression') return false
  return isRequire(node.callee, names) || isCreateRequireCall(node.callee, names)
}

/**
 * What `node`, where it sits, does with `require`, `module.require` or `createRequire`: loads a
 * literal specifier, or uses one in a way the walker cannot follow, which it names.
 */
export function requireUse(node: Node, place: Place | undefined, names: RequireNames) {
  if (node.type === 'CallExpression' && isRequireCall(node, names)) {
    const [argument] = node.arguments
    if (argument?.type === 'Literal' && typeof argument.value === 'string') {
      return { load: argument.value }
    }
    return { fail: 'a require of a specifier the walker cannot read' }
  }
  if (!isUse(place) || isCallee(place)) return undefined
  if (isRequire(node, names)) return { fail: 'require used as a value' }
  if (isCreateRequire(node, names)) return { fail: 'createRequire used as a value' }
  if (isCreateRequireCall(node, names) && !isFollowedCreatedRequire(place)) {
    return { fail: 'a createRequire result the walker cannot follow' }
  }
  return undefined
}
