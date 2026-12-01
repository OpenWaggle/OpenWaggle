import { parseSync } from 'vite'
import {
  arrayField,
  type AstNode,
  constantString,
  field,
  identifierName,
  isAstNode,
  nodeField,
} from './main-bundle-ast'

/*
 * The file names a CommonJS bundle joins onto a directory, its own above all: `path.join(__dirname, name)`,
 * however the minifier writes it. Rolldown hoists a constant into a lazy module initializer
 * (`DQe = \`attachment-parser-worker-entry.js\``) and calls `X.default.join(__dirname, DQe)` or
 * `(0, X.join)(__dirname, DQe)`, so a name the second argument refers to resolves through every
 * constant string assigned to it. A name minified code reuses in two scopes resolves to both
 * strings, which can only accept a start the bundle does not make, never miss one it makes.
 */

/** `x.join`, also written `(0, x.join)` so the call has no `this`. */
function isJoinCallee(callee: AstNode | undefined): boolean {
  if (callee === undefined) return false
  if (callee.type === 'ParenthesizedExpression') {
    return isJoinCallee(nodeField(callee, 'expression'))
  }
  if (callee.type === 'SequenceExpression') {
    const last = arrayField(callee, 'expressions').at(-1)
    return isAstNode(last) && isJoinCallee(last)
  }
  return (
    callee.type === 'MemberExpression' && identifierName(nodeField(callee, 'property')) === 'join'
  )
}

function children(node: AstNode) {
  const found: unknown[] = []
  for (const key of Object.keys(node)) {
    if (key === 'type') continue
    const child = field(node, key)
    if (typeof child === 'object' && child !== null) found.push(child)
  }
  return found
}

type Bindings = Map<string, Set<string>>

function addBinding(bindings: Bindings, name: string | undefined, value?: string) {
  if (name === undefined || value === undefined) return
  const values = bindings.get(name) ?? new Set<string>()
  values.add(value)
  bindings.set(name, values)
}

/** `name = \`file\`` or `var name = \`file\``: a constant string a later join may refer to by name. */
function recordBinding(node: AstNode, bindings: Bindings) {
  if (node.type === 'VariableDeclarator') {
    addBinding(
      bindings,
      identifierName(nodeField(node, 'id')),
      constantString(nodeField(node, 'init')),
    )
    return
  }
  if (node.type === 'AssignmentExpression' && field(node, 'operator') === '=') {
    addBinding(
      bindings,
      identifierName(nodeField(node, 'left')),
      constantString(nodeField(node, 'right')),
    )
  }
}

/** The two first arguments of a `join(directory, name)` call, when `node` is one. */
function joinOperands(node: AstNode) {
  if (node.type !== 'CallExpression' || !isJoinCallee(nodeField(node, 'callee'))) return undefined
  const [directory, name] = arrayField(node, 'arguments')
  if (!isAstNode(directory) || !isAstNode(name)) return undefined
  return { fromDirname: identifierName(directory) === '__dirname', name }
}

function resolvedNames(operands: readonly AstNode[], bindings: Bindings) {
  const names = new Set<string>()
  for (const operand of operands) {
    const literal = constantString(operand)
    if (literal !== undefined) names.add(literal)
    for (const bound of bindings.get(identifierName(operand) ?? '') ?? []) names.add(bound)
  }
  return names
}

/**
 * The file names `source` joins onto a directory, constants resolved: `fromDirname` onto
 * `__dirname`, `fromAnyDirectory` onto any directory, `__dirname` included.
 */
export function joinedNames(source: string) {
  const parsed = parseSync('bundle.cjs', source, { sourceType: 'script' })
  const syntaxError = parsed.errors[0]
  if (syntaxError) throw new Error(`Could not parse the bundle: ${syntaxError.message}`)
  const bindings: Bindings = new Map()
  const fromDirname: AstNode[] = []
  const fromAnyDirectory: AstNode[] = []
  const pending: unknown[] = [parsed.program]
  while (pending.length > 0) {
    const value = pending.pop()
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items)
      continue
    }
    if (!isAstNode(value)) continue
    recordBinding(value, bindings)
    const join = joinOperands(value)
    if (join !== undefined) {
      fromAnyDirectory.push(join.name)
      if (join.fromDirname) fromDirname.push(join.name)
    }
    pending.push(...children(value))
  }
  return {
    fromDirname: resolvedNames(fromDirname, bindings),
    fromAnyDirectory: resolvedNames(fromAnyDirectory, bindings),
  }
}

/** The file names `source` joins onto `__dirname`, constants resolved. */
export function dirnameJoinedNames(source: string) {
  return joinedNames(source).fromDirname
}
