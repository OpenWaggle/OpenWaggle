/** Reading the ESTree nodes `parseSync` (oxc) returns for a built bundle, without a schema per node. */

export interface AstNode {
  readonly type: string
}

export function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  )
}

export function field(node: AstNode, key: string) {
  const value: unknown = Reflect.get(node, key)
  return value
}

/** An array field's items, or none when the field is not an array. */
export function arrayField(node: AstNode, key: string) {
  const value = field(node, key)
  if (!Array.isArray(value)) return []
  const items: readonly unknown[] = value
  return items
}

export function nodeField(node: AstNode, key: string) {
  const value = field(node, key)
  return isAstNode(value) ? value : undefined
}

export function identifierName(node: AstNode | undefined) {
  if (node?.type !== 'Identifier') return undefined
  const name = field(node, 'name')
  return typeof name === 'string' ? name : undefined
}

/** A string literal, or a template literal with no substitutions, which Rolldown emits. */
export function constantString(node: AstNode | undefined) {
  if (node?.type === 'Literal') {
    const value = field(node, 'value')
    return typeof value === 'string' ? value : undefined
  }
  if (node?.type !== 'TemplateLiteral') return undefined
  const quasis = arrayField(node, 'quasis')
  if (arrayField(node, 'expressions').length > 0 || quasis.length !== 1) return undefined
  const [quasi] = quasis
  if (!isAstNode(quasi)) return undefined
  const value = field(quasi, 'value')
  if (typeof value !== 'object' || value === null || !('cooked' in value)) return undefined
  return typeof value.cooked === 'string' ? value.cooked : undefined
}
