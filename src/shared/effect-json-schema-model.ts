/**
 * The JSON Schema objects `makeJsonSchema` writes, and the pieces of Effect 3's generator that
 * work on them alone: published annotations, merged refinements, compacted unions, literal and
 * enum schemas, and the errors for what JSON Schema cannot describe.
 */
import type * as Schema from 'effect/Schema'
import type * as SchemaAST from 'effect/SchemaAST'

/**
 * A JSON Schema object as Effect 3 wrote it. A `jsonSchema` annotation merges its own fragment
 * into it, with any keys and values, so every keyword reads as `unknown`.
 */
export interface JsonSchema {
  $schema?: unknown
  $defs?: unknown
  $id?: unknown
  $ref?: unknown
  $comment?: unknown
  not?: unknown
  type?: unknown
  enum?: unknown
  anyOf?: unknown
  allOf?: unknown
  oneOf?: unknown
  title?: unknown
  description?: unknown
  default?: unknown
  examples?: unknown
  items?: unknown
  prefixItems?: unknown
  additionalItems?: unknown
  minItems?: unknown
  maxItems?: unknown
  required?: unknown
  properties?: unknown
  additionalProperties?: unknown
  patternProperties?: unknown
  propertyNames?: unknown
  minLength?: unknown
  maxLength?: unknown
  pattern?: unknown
  minimum?: unknown
  maximum?: unknown
  exclusiveMinimum?: unknown
  exclusiveMaximum?: unknown
  multipleOf?: unknown
}

export type Annotations = Schema.Annotations.Annotations | undefined

export type Path = readonly PropertyKey[]

/** A literal schema holds exactly its `type` and its `enum`. */
const LITERAL_KEY_COUNT = 2

/** `never` with only Effect 3's own annotation holds its `$id`, `not` and `title`. */
const ANNOTATED_NEVER_KEY_COUNT = 3

export const constNever: JsonSchema = { $id: '/schemas/never', not: {} }
export const constAny: JsonSchema = { $id: '/schemas/any' }
export const constUnknown: JsonSchema = { $id: '/schemas/unknown' }
export const constVoid: JsonSchema = { $id: '/schemas/void' }
export const constObject: JsonSchema = {
  $id: '/schemas/object',
  anyOf: [{ type: 'object' }, { type: 'array' }],
}
export const constEmptyStruct: JsonSchema = {
  $id: '/schemas/%7B%7D',
  anyOf: [{ type: 'object' }, { type: 'array' }],
}

export function isJsonSchema(value: unknown): value is JsonSchema {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value)
}

export function stringAnnotation(annotations: Annotations, key: string) {
  const value = annotations?.[key]
  return typeof value === 'string' ? value : undefined
}

function isJsonValue(value: unknown, visited = new Set<unknown>()): boolean {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return true
  }
  if (typeof value !== 'object') return false
  if (visited.has(value)) return false
  visited.add(value)
  try {
    if (Array.isArray(value)) return value.every((item: unknown) => isJsonValue(item, visited))
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== null && prototype !== Object.prototype) return false
    if (Object.getOwnPropertySymbols(value).length > 0) return false
    return Object.values(value).every((item: unknown) => isJsonValue(item, visited))
  } finally {
    visited.delete(value)
  }
}

/** The `description`, `title`, `default` and `examples` Effect 3 published for annotations. */
export function jsonAnnotations(annotations: Annotations) {
  const out: JsonSchema = {}
  const description = stringAnnotation(annotations, 'description')
  const title = stringAnnotation(annotations, 'title')
  if (description !== undefined) out.description = description
  if (title !== undefined) out.title = title
  if (annotations !== undefined && 'default' in annotations && isJsonValue(annotations.default)) {
    out.default = annotations.default
  }
  const examples = annotations?.examples
  if (isUnknownArray(examples)) {
    const jsonExamples = examples.filter((example) => isJsonValue(example))
    if (jsonExamples.length > 0) out.examples = jsonExamples
  }
  return Object.keys(out).length === 0 ? undefined : out
}

export function addAnnotations(jsonSchema: JsonSchema, annotations: JsonSchema | undefined) {
  if (annotations === undefined || Object.keys(annotations).length === 0) return jsonSchema
  if ('$ref' in jsonSchema) return { allOf: [jsonSchema], ...annotations }
  return { ...jsonSchema, ...annotations }
}

type MergedKeyword =
  | 'minLength'
  | 'maxLength'
  | 'pattern'
  | 'minItems'
  | 'maxItems'
  | 'minimum'
  | 'maximum'
  | 'exclusiveMinimum'
  | 'exclusiveMaximum'
  | 'multipleOf'

type KeepBound = (value: unknown, bound: unknown) => boolean

const isAbove: KeepBound = (value, bound) =>
  typeof value === 'number' && typeof bound === 'number' && value > bound
const isBelow: KeepBound = (value, bound) =>
  typeof value === 'number' && typeof bound === 'number' && value < bound
const differs: KeepBound = (value, bound) => value !== bound

/** Effect 3 kept an inherited bound in `allOf` only when the refinement's own bound was looser. */
const MERGED_KEYWORDS: readonly (readonly [MergedKeyword, KeepBound])[] = [
  ['minLength', isAbove],
  ['maxLength', isBelow],
  ['pattern', differs],
  ['minItems', isAbove],
  ['maxItems', isBelow],
  ['minimum', isAbove],
  ['maximum', isBelow],
  ['exclusiveMinimum', isAbove],
  ['exclusiveMaximum', isBelow],
  ['multipleOf', differs],
]

export function mergeRefinements(
  from: JsonSchema,
  hook: JsonSchema,
  annotations: JsonSchema | undefined,
) {
  const out: JsonSchema = { ...from, ...annotations, ...hook }
  let allOf: unknown[] = isUnknownArray(out.allOf) ? [...out.allOf] : []
  for (const [name, keep] of MERGED_KEYWORDS) {
    if (name in hook && name in from) {
      const inherited: JsonSchema = {}
      inherited[name] = from[name]
      allOf.unshift(inherited)
      allOf = allOf.filter(
        (item) => !isJsonSchema(item) || !(name in item) || keep(item[name], hook[name]),
      )
    }
  }
  if (allOf.length === 0) delete out.allOf
  else out.allOf = allOf
  return out
}

/** The `enum` of a schema that is a bare literal, which a union can merge with its neighbour. */
function compactableEnum(jsonSchema: JsonSchema) {
  const values = jsonSchema.enum
  if (!isUnknownArray(values)) return undefined
  if (!('type' in jsonSchema) || Object.keys(jsonSchema).length !== LITERAL_KEY_COUNT) {
    return undefined
  }
  return values
}

export function isNeverWithoutCustomAnnotations(jsonSchema: JsonSchema) {
  return (
    jsonSchema === constNever ||
    (jsonSchema.$id === constNever.$id &&
      Object.keys(jsonSchema).length === ANNOTATED_NEVER_KEY_COUNT &&
      jsonSchema.title === 'never')
  )
}

/** Two neighbouring literals of one `type` as a single `enum`, Effect 3's union compaction. */
function mergedLiterals(last: JsonSchema, member: JsonSchema) {
  const memberEnum = compactableEnum(member)
  const lastEnum = compactableEnum(last)
  if (memberEnum === undefined || lastEnum === undefined || last.type !== member.type) {
    return undefined
  }
  const merged: JsonSchema = { type: last.type, enum: [...lastEnum, ...memberEnum] }
  return merged
}

function isAnything(jsonSchema: JsonSchema) {
  const id = jsonSchema.$id
  return id === constAny.$id || id === constUnknown.$id || id === constVoid.$id
}

export function compactUnion(members: readonly JsonSchema[]) {
  const out: JsonSchema[] = []
  for (const member of members) {
    if (isNeverWithoutCustomAnnotations(member)) continue
    if (isAnything(member)) return [member]
    const last = out[out.length - 1]
    const merged = last === undefined ? undefined : mergedLiterals(last, member)
    if (merged === undefined) out.push(member)
    else out[out.length - 1] = merged
  }
  return out
}

export function atPathSuffix(path: Path) {
  return path.length > 0
    ? ` at path: ${path.map((key) => `[${JSON.stringify(key)}]`).join('')}`
    : ''
}

export function unsupported(path: Path, ast: SchemaAST.AST) {
  return new Error(
    `Missing annotation${atPathSuffix(path)}\nschema (${ast._tag}): cannot be described as JSON Schema`,
  )
}

export function literalSchema(ast: SchemaAST.Literal, path: Path) {
  const literal = ast.literal
  if (typeof literal === 'string') return { type: 'string', enum: [literal] }
  if (typeof literal === 'number') return { type: 'number', enum: [literal] }
  if (typeof literal === 'boolean') return { type: 'boolean', enum: [literal] }
  throw unsupported(path, ast)
}

export function enumSchema(ast: SchemaAST.Enum) {
  const anyOf = ast.enums.map(([title, value]) => ({
    type: typeof value === 'number' ? 'number' : 'string',
    title,
    enum: [value],
  }))
  const jsonSchema: JsonSchema =
    anyOf.length > 0 ? { $comment: '/schemas/enums', anyOf } : constNever
  return jsonSchema
}
