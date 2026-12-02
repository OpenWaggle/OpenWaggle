/**
 * Syntax helpers for the code-from-strings rule (scripts/standards/code-from-strings.ts): reading
 * values through wrappers, string text, call names and the file's own `const` bindings.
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

/** Where a node sits: its parent and the parent's field that holds it. */
export interface SiteContext {
  readonly parent: AstNode | undefined
  readonly key: string | undefined
  readonly bindings: Bindings
  /** Inside an assertion: an argument of `expect(…)`, of its matcher, or of `expect.any(…)`. */
  readonly asserted: boolean
}

/** Every `name = <init>` declarator and function declaration in the file, by name, whatever its scope. */
export type Bindings = ReadonlyMap<string, readonly AstNode[]>

/** Objects whose `eval`, `Function` or timers are the global ones. */
export const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'global', 'self', 'top', 'frames'])

/** Expression wrappers that do not change the value: parentheses, `as`, `satisfies`, `!`, `<T>`. */
const VALUE_WRAPPERS = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'ChainExpression',
])
/** How many `const a = b` hops a value is followed through. */
const MAX_BINDING_HOPS = 3

export function unwrap(node: unknown) {
  let current = isAstNode(node) ? node : undefined
  while (current !== undefined && VALUE_WRAPPERS.has(current.type)) {
    current = nodeField(current, 'expression')
  }
  return current
}

/** `(0, eval)` calls `eval`: a sequence's value is its last expression. */
export function sequenceValue(node: AstNode | undefined) {
  if (node?.type !== 'SequenceExpression') return node
  return unwrap(arrayField(node, 'expressions').at(-1))
}

export function argumentsOf(node: AstNode) {
  return arrayField(node, 'arguments').map(unwrap)
}

export function isCall(node: AstNode) {
  return node.type === 'CallExpression' || node.type === 'NewExpression'
}

function quasiText(quasi: unknown) {
  const value = isAstNode(quasi) ? field(quasi, 'value') : undefined
  if (typeof value !== 'object' || value === null || !('cooked' in value)) return ''
  return typeof value.cooked === 'string' ? value.cooked : ''
}

/** A string's text, or a template's text up to its first substitution (`data:…${code}`). */
export function leadingText(node: AstNode | undefined): string | undefined {
  if (node?.type === 'BinaryExpression' && field(node, 'operator') === '+') {
    return leadingText(unwrap(nodeField(node, 'left')))
  }
  const constant = constantString(node)
  if (constant !== undefined || node?.type !== 'TemplateLiteral') return constant
  return quasiText(arrayField(node, 'quasis')[0])
}

/**
 * The text of a string, a template or a `+` concatenation with a string in it, each substitution
 * or unknown operand written `${}`; undefined for anything else.
 */
export function stringText(node: AstNode | undefined): string | undefined {
  const constant = constantString(node)
  if (constant !== undefined) return constant
  if (node?.type === 'TemplateLiteral') return arrayField(node, 'quasis').map(quasiText).join('${}')
  if (node?.type !== 'BinaryExpression' || field(node, 'operator') !== '+') return undefined
  const left = stringText(unwrap(nodeField(node, 'left')))
  const right = stringText(unwrap(nodeField(node, 'right')))
  if (left === undefined && right === undefined) return undefined
  return `${left ?? '${}'}${right ?? '${}'}`
}

/** A member's property name: `b` in `a.b` and `a['b']`, not `a[b]`. */
export function propertyName(member: AstNode | undefined) {
  if (member?.type !== 'MemberExpression') return undefined
  const property = nodeField(member, 'property')
  if (field(member, 'computed') === true) return constantString(property)
  return identifierName(property)
}

/** The name a call is made by: `spawn` for `spawn()`, `cp.spawn()` and `Bun.spawn()`. */
export function calleeName(node: AstNode) {
  const callee = sequenceValue(unwrap(nodeField(node, 'callee')))
  return identifierName(callee) ?? propertyName(callee)
}

/** `globalThis.eval`, `window['Function']`: a global reached through a global object. */
export function isGlobalMember(node: AstNode | undefined, names: ReadonlySet<string>) {
  if (node?.type !== 'MemberExpression') return false
  const object = identifierName(unwrap(nodeField(node, 'object')))
  const name = propertyName(node)
  return object !== undefined && GLOBAL_OBJECTS.has(object) && name !== undefined && names.has(name)
}

/** `names` itself, or reached through a global object. */
export function isGlobal(node: AstNode | undefined, names: ReadonlySet<string>) {
  const name = identifierName(node)
  return (name !== undefined && names.has(name)) || isGlobalMember(node, names)
}

/** A property's value in an object literal, by its written name. */
export function propertyValue(object: AstNode | undefined, name: string) {
  if (object?.type !== 'ObjectExpression') return undefined
  for (const property of arrayField(object, 'properties')) {
    if (!isAstNode(property) || property.type !== 'Property') continue
    const key = nodeField(property, 'key')
    const computed = field(property, 'computed') === true
    if ((!computed && identifierName(key) === name) || constantString(key) === name) {
      return unwrap(nodeField(property, 'value'))
    }
  }
  return undefined
}

/** Declarations whose name holds the declaration itself: a function, not a value. */
const FUNCTION_DECLARATIONS = new Set(['FunctionDeclaration', 'TSDeclareFunction'])

/** `const name = init` declarators by name, and function declarations as themselves. */
export function collectBindings(declarations: readonly AstNode[]) {
  const bindings = new Map<string, AstNode[]>()
  for (const declaration of declarations) {
    const name = identifierName(nodeField(declaration, 'id'))
    const value = FUNCTION_DECLARATIONS.has(declaration.type)
      ? declaration
      : unwrap(nodeField(declaration, 'init'))
    if (name === undefined || value === undefined) continue
    bindings.set(name, [...(bindings.get(name) ?? []), value])
  }
  return bindings
}

/**
 * The node and what it may hold: an identifier is followed to the initial values of the file's
 * declarators of that name, a few hops deep. Scope is ignored, so this is best effort both ways.
 */
export function candidates(node: AstNode | undefined, bindings: Bindings) {
  const found: AstNode[] = []
  let frontier = node === undefined ? [] : [node]
  for (let hop = 0; hop <= MAX_BINDING_HOPS && frontier.length > 0; hop += 1) {
    found.push(...frontier)
    frontier = frontier.flatMap((item) => {
      const name = identifierName(item)
      return name === undefined
        ? []
        : (bindings.get(name) ?? []).filter((next) => !found.includes(next))
    })
  }
  return found
}

/** Some candidate of `node` passes `test`. */
export function mayHold(
  node: AstNode | undefined,
  bindings: Bindings,
  test: (candidate: AstNode) => boolean,
) {
  return candidates(node, bindings).some(test)
}

/** A string written in the code: a string, a template or a concatenation with a string in it. */
export function isStringLike(node: AstNode) {
  return stringText(node) !== undefined
}
