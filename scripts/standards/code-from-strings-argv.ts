/**
 * A script's hand-written "am I the script being run?" check against `process.argv[1]`, for the
 * code-from-strings rule (scripts/standards/code-from-strings.ts).
 *
 * The argument list is `process.argv` or `Bun.argv`, by dot or computed access
 * (`process['argv']`), or a name the file binds to one: `const argv = process.argv`,
 * `const { argv } = process` or `import { argv } from 'node:process'`, through further `const`
 * aliases. A read of its path argument is `[1]`, `.at(1)`, `.slice(1)` (which opens with it), or a
 * destructure of index 1. Names are followed by name only, whatever their scope, so best effort: an
 * argument list passed in through a parameter gets past it.
 */
import {
  arrayField,
  type AstNode,
  constantString,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from '../support/estree'
import { propertyName, unwrap } from './code-from-strings-syntax'

/** Names that hold the argument list. */
export type ArgvAliases = ReadonlySet<string>

const ARGV_OWNERS = new Set(['process', 'Bun'])
const PROCESS_MODULES = new Set(['process', 'node:process'])
const ARGV = 'argv'
/** How many rounds of `const b = a` aliases are followed. */
const MAX_ALIAS_ROUNDS = 3

function objectOf(node: AstNode | undefined) {
  return node === undefined ? undefined : unwrap(nodeField(node, 'object'))
}

/** `process.argv`, `Bun.argv`, `process['argv']`, or a name bound to one. */
function isArgv(node: AstNode | undefined, aliases: ArgvAliases) {
  const value = unwrap(node)
  const name = identifierName(value)
  if (name !== undefined) return aliases.has(name)
  return propertyName(value) === ARGV && ARGV_OWNERS.has(identifierName(objectOf(value)) ?? '')
}

function isOne(node: AstNode | undefined) {
  return node?.type === 'Literal' && (field(node, 'value') === 1 || field(node, 'value') === '1')
}

/** `{ argv }` or `{ argv: name }` destructured from `process` or `Bun`: the local name. */
function destructuredArgvName(pattern: AstNode | undefined, init: AstNode | undefined) {
  if (pattern?.type !== 'ObjectPattern') return undefined
  if (!ARGV_OWNERS.has(identifierName(unwrap(init)) ?? '')) return undefined
  const property = arrayField(pattern, 'properties').find(
    (item) => isAstNode(item) && identifierName(nodeField(item, 'key')) === ARGV,
  )
  return isAstNode(property) ? identifierName(nodeField(property, 'value')) : undefined
}

/** `import { argv } from 'node:process'`: the local name. */
function importedArgvName(node: AstNode, parent: AstNode | undefined) {
  if (node.type !== 'ImportSpecifier' || parent?.type !== 'ImportDeclaration') return undefined
  const imported = nodeField(node, 'imported')
  const source = constantString(nodeField(parent, 'source'))
  const named = identifierName(imported) ?? constantString(imported)
  if (named !== ARGV || !PROCESS_MODULES.has(source ?? '')) return undefined
  return identifierName(nodeField(node, 'local'))
}

/** The names the file binds to the argument list. */
export function argvAliases(
  nodes: readonly { readonly node: AstNode; readonly parent: AstNode | undefined }[],
) {
  const aliases = new Set<string>()
  const declarators: AstNode[] = []
  for (const { node, parent } of nodes) {
    const imported = importedArgvName(node, parent)
    if (imported !== undefined) aliases.add(imported)
    if (node.type === 'VariableDeclarator') declarators.push(node)
  }
  for (let round = 0; round < MAX_ALIAS_ROUNDS; round += 1) {
    const before = aliases.size
    for (const declarator of declarators) {
      const id = nodeField(declarator, 'id')
      const init = nodeField(declarator, 'init')
      const name = isArgv(init, aliases) ? identifierName(id) : destructuredArgvName(id, init)
      if (name !== undefined) aliases.add(name)
    }
    if (aliases.size === before) break
  }
  return aliases
}

/** `[, script] = argv` or `{ 1: script } = argv`. */
function patternReadsScriptPath(pattern: AstNode | undefined) {
  if (pattern?.type === 'ArrayPattern') return isAstNode(arrayField(pattern, 'elements')[1])
  if (pattern?.type !== 'ObjectPattern') return false
  return arrayField(pattern, 'properties').some(
    (property) => isAstNode(property) && isOne(nodeField(property, 'key')),
  )
}

/** `argv.at(1)` or `argv.slice(1)`. */
function callReadsScriptPath(node: AstNode, aliases: ArgvAliases) {
  const callee = unwrap(nodeField(node, 'callee'))
  const method = propertyName(callee)
  return (
    (method === 'at' || method === 'slice') &&
    isArgv(objectOf(callee), aliases) &&
    isOne(unwrap(arrayField(node, 'arguments')[0]))
  )
}

/**
 * `process.argv[1]`, `argv.at(1)`, `argv.slice(1)`, or a destructure of index 1, optional chains
 * included.
 */
export function readsScriptPath(node: AstNode, aliases: ArgvAliases) {
  if (node.type === 'MemberExpression') {
    return isArgv(nodeField(node, 'object'), aliases) && isOne(nodeField(node, 'property'))
  }
  if (node.type === 'CallExpression') return callReadsScriptPath(node, aliases)
  if (node.type === 'VariableDeclarator') {
    return isArgv(nodeField(node, 'init'), aliases) && patternReadsScriptPath(nodeField(node, 'id'))
  }
  if (node.type === 'AssignmentExpression') {
    return (
      isArgv(nodeField(node, 'right'), aliases) && patternReadsScriptPath(nodeField(node, 'left'))
    )
  }
  return false
}
