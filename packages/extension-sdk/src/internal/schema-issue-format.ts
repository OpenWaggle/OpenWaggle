/**
 * Values and schemas printed the way Effect 3 printed them inside a schema message: `formatUnknown`
 * is its `Inspectable.formatUnknown` and `formatAst` the way its `SchemaAST` nodes printed.
 */
import type * as Schema from 'effect/Schema'
import type * as SchemaAST from 'effect/SchemaAST'

const CIRCULAR = '[Circular]'

export function annotationString(
  annotations: Schema.Annotations.Annotations | undefined,
  key: string,
) {
  const value = annotations?.[key]
  return typeof value === 'string' ? value : undefined
}

/** The text of the `toString` a value overrides, which Effect 3 printed it with. */
function ownToStringText(value: object) {
  const toString: unknown = Reflect.get(value, 'toString')
  if (
    typeof toString !== 'function' ||
    toString === Object.prototype.toString ||
    toString === Array.prototype.toString
  ) {
    return undefined
  }
  try {
    const text: unknown = Reflect.apply(toString, value, [])
    return typeof text === 'string' ? text : String(text)
  } catch {
    return '[toString threw]'
  }
}

function ownKeys(value: object) {
  try {
    return Reflect.ownKeys(value)
  } catch {
    return ['[ownKeys threw]']
  }
}

function formatPropertyKey(key: PropertyKey) {
  return typeof key === 'string' ? JSON.stringify(key) : String(key)
}

function formatDate(value: Date) {
  try {
    return value.toISOString()
  } catch {
    return 'Invalid Date'
  }
}

function constructorName(value: object) {
  const constructor: unknown = Reflect.get(value, 'constructor')
  return typeof constructor === 'function' && constructor !== Object ? constructor.name : ''
}

/** A value as Effect 3 printed it after `actual`. */
export function formatUnknown(input: unknown) {
  const seen = new WeakSet<object>()
  const once = (value: object, print: () => string) => {
    if (seen.has(value)) return CIRCULAR
    seen.add(value)
    return print()
  }
  const formatObject = (value: object) => {
    const text = ownToStringText(value)
    if (text !== undefined) {
      if (value instanceof Error && value.cause !== undefined && value.cause !== null) {
        return `${text} (cause: ${go(value.cause)})`
      }
      return text
    }
    if (value instanceof Set || value instanceof Map) {
      return once(value, () => `${value.constructor.name}(${go(Array.from(value))})`)
    }
    return once(value, () => {
      const body = `{${ownKeys(value)
        .map((key) => `${formatPropertyKey(key)}:${go(Reflect.get(value, key))}`)
        .join(',')}}`
      const name = constructorName(value)
      return name === '' ? body : `${name}(${body})`
    })
  }
  const go = (value: unknown): string => {
    if (Array.isArray(value)) {
      return once(value, () => `[${value.map((item: unknown) => go(item)).join(',')}]`)
    }
    if (value instanceof Date) return formatDate(value)
    if (typeof value === 'object' && value !== null) return formatObject(value)
    if (typeof value === 'string') return JSON.stringify(value)
    if (typeof value === 'bigint') return `${String(value)}n`
    return String(value)
  }
  return go(input)
}

export function formatPath(path: readonly PropertyKey[]) {
  return path.map((key) => `[${formatPropertyKey(key)}]`).join('')
}

/** What a node's own annotations say it is: `identifier`, then `title`, then `description`. */
function annotatedExpectation(annotations: Schema.Annotations.Annotations | undefined) {
  return (
    annotationString(annotations, 'identifier') ??
    annotationString(annotations, 'title') ??
    annotationString(annotations, 'description')
  )
}

const KEYWORDS: Readonly<Partial<Record<SchemaAST.AST['_tag'], string>>> = {
  String: 'string',
  Number: 'number',
  Boolean: 'boolean',
  BigInt: 'bigint',
  Symbol: 'symbol',
  Unknown: 'unknown',
  Any: 'any',
  Never: 'never',
  Void: 'void',
  Undefined: 'undefined',
  Null: 'null',
  ObjectKeyword: 'object',
}

function formatTuple(ast: SchemaAST.Arrays) {
  const elements = ast.elements
    .map((element) => formatAst(element) + (element.context?.isOptional === true ? '?' : ''))
    .join(', ')
  const [head, ...tail] = ast.rest
  if (head === undefined) return `readonly [${elements}]`
  const headText = formatAst(head)
  const wrappedHead = headText.includes(' | ') ? `(${headText})` : headText
  if (tail.length > 0) {
    const tailText = tail.map((item) => formatAst(item)).join(', ')
    return ast.elements.length > 0
      ? `readonly [${elements}, ...${wrappedHead}[], ${tailText}]`
      : `readonly [...${wrappedHead}[], ${tailText}]`
  }
  return ast.elements.length > 0
    ? `readonly [${elements}, ...${wrappedHead}[]]`
    : `ReadonlyArray<${headText}>`
}

function formatObjects(ast: SchemaAST.Objects) {
  const properties = ast.propertySignatures.map((property) => {
    const context = property.type.context
    const readonly = context?.isMutable === true ? '' : 'readonly '
    const optional = context?.isOptional === true ? '?' : ''
    return `${readonly}${String(property.name)}${optional}: ${formatAst(property.type)}`
  })
  const indexes = ast.indexSignatures.map(
    (index) => `readonly [x: ${formatAst(index.parameter)}]: ${formatAst(index.type)}`,
  )
  const members = [...properties, ...indexes]
  return members.length === 0 ? '{}' : `{ ${members.join('; ')} }`
}

function formatEnum(ast: SchemaAST.Enum) {
  return `<enum ${String(ast.enums.length)} value(s): ${ast.enums
    .map(([, value]) => JSON.stringify(value))
    .join(' | ')}>`
}

function formatStructure(ast: SchemaAST.AST): string {
  const keyword = KEYWORDS[ast._tag]
  if (keyword !== undefined) return keyword
  if (ast._tag === 'Literal') return formatUnknown(ast.literal)
  if (ast._tag === 'UniqueSymbol') return String(ast.symbol)
  if (ast._tag === 'Enum') return formatEnum(ast)
  if (ast._tag === 'TemplateLiteral') {
    return `\`${ast.parts.map((part) => `\${${formatAst(part)}}`).join('')}\``
  }
  if (ast._tag === 'Union') return ast.types.map((type) => formatAst(type)).join(' | ')
  if (ast._tag === 'Arrays') return formatTuple(ast)
  if (ast._tag === 'Objects') return formatObjects(ast)
  if (ast._tag === 'Suspend') return '<suspended schema>'
  if (ast._tag === 'Declaration') return '<declaration schema>'
  return ast._tag
}

const NO_CHECKS: readonly SchemaAST.Check<unknown>[] = []

export function checksOf(ast: SchemaAST.AST) {
  return ast.checks ?? NO_CHECKS
}

/** The node itself, before its checks: its annotations, or its structure. */
function formatBase(ast: SchemaAST.AST) {
  return annotatedExpectation(ast.annotations) ?? formatStructure(ast)
}

/** The schema as Effect 3 printed it, with the first `checkCount` checks applied. */
export function formatWithChecks(ast: SchemaAST.AST, checkCount: number) {
  let text = formatBase(ast)
  checksOf(ast)
    .slice(0, checkCount)
    .forEach((check, index) => {
      const identifier = annotationString(check.annotations, 'identifier')
      if (identifier !== undefined) {
        text = identifier
        return
      }
      const expected =
        annotationString(check.annotations, 'title') ??
        annotationString(check.annotations, 'description')
      if (expected === undefined) text = `{ ${text} | filter }`
      else text = index > 0 ? `${text} & ${expected}` : expected
    })
  return text
}

/** A schema as Effect 3 printed it in a message, such as `{ readonly a: string }`. */
export function formatAst(ast: SchemaAST.AST): string {
  return formatWithChecks(ast, checksOf(ast).length)
}
