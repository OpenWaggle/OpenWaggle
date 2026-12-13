/**
 * Walking a parsed file for the code-from-strings rule (scripts/standards/code-from-strings.ts):
 * every node with its parent, its enclosing named function, and whether it is asserted on.
 */
import { type AstNode, field, identifierName, isAstNode, nodeField } from '../support/estree'

function childEntries(node: AstNode) {
  return Object.keys(node)
    .filter((key) => key !== 'type')
    .map((key) => {
      const entry: readonly [string, unknown] = [key, field(node, key)]
      return entry
    })
}

export interface Visit {
  readonly node: AstNode
  readonly parent: AstNode | undefined
  readonly key: string | undefined
  /** The nearest enclosing named function. */
  readonly owner: string | undefined
  readonly asserted: boolean
}

interface Pending {
  readonly value: unknown
  readonly parent: AstNode | undefined
  readonly key: string | undefined
  readonly owner: string | undefined
  readonly asserted: boolean
}

const FUNCTION_TYPES = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

/** A function's name: its own, or the declarator, property or method it is assigned to. */
function functionName(node: AstNode, parent: AstNode | undefined) {
  const own = identifierName(nodeField(node, 'id'))
  if (own !== undefined || parent === undefined) return own
  if (parent.type === 'VariableDeclarator') return identifierName(nodeField(parent, 'id'))
  if (parent.type === 'Property' || parent.type === 'MethodDefinition') {
    return identifierName(nodeField(parent, 'key'))
  }
  return undefined
}

/** The root of a callee chain: `expect` in `expect(x).not.toEqual` and `expect.arrayContaining`. */
function calleeRoot(node: AstNode | undefined): AstNode | undefined {
  if (node?.type === 'MemberExpression') return calleeRoot(nodeField(node, 'object'))
  if (node?.type === 'CallExpression') return calleeRoot(nodeField(node, 'callee'))
  return node
}

/** A call whose arguments are asserted on: `expect(…)`, its matchers and asymmetric matchers. */
export function isAssertion(node: AstNode) {
  return (
    node.type === 'CallExpression' &&
    identifierName(calleeRoot(nodeField(node, 'callee'))) === 'expect'
  )
}

/** Every node of `program` with its parent, enclosing function and whether it is asserted on. */
export function visits(program: AstNode) {
  const found: Visit[] = []
  const pending: Pending[] = [
    { value: program, parent: undefined, key: undefined, owner: undefined, asserted: false },
  ]
  while (pending.length > 0) {
    const item = pending.pop()
    if (item === undefined) break
    const { value, parent, key } = item
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items.map((child) => ({ ...item, value: child })))
      continue
    }
    if (!isAstNode(value)) continue
    found.push({ node: value, parent, key, owner: item.owner, asserted: item.asserted })
    const owner = FUNCTION_TYPES.has(value.type)
      ? (functionName(value, parent) ?? item.owner)
      : item.owner
    const assertion = isAssertion(value)
    for (const [childKey, child] of childEntries(value)) {
      if (typeof child === 'object') {
        const asserted = item.asserted || (assertion && childKey === 'arguments')
        pending.push({ value: child, parent: value, key: childKey, owner, asserted })
      }
    }
  }
  return found
}
