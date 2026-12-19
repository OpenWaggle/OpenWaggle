/**
 * Makes MCP tool properties that declare a `default` optional.
 *
 * Some servers list a property under `required` and also give it a `default` (Playwright MCP's
 * `browser_take_screenshot` `scale`, for one). Pi validates a call's arguments against the listed
 * schema before it runs the tool and never fills in defaults, so a call that leaves the property
 * out, as the default invites, was refused although the server would use its default (#586). The
 * property is dropped from `required`; no default is inserted, the server applies its own.
 *
 * Only a default written on the property's own schema counts: one that lives behind a `$ref` is
 * not resolved, so that property stays required.
 *
 * The repair must never refuse a call the listed schema accepts, so it only loosens subschemas whose
 * looser match can only accept more. Under `if`, `not`, `oneOf` and `contains` it can refuse more:
 * the other branch applies, the excluded shape grows, a second `oneOf` branch matches, or
 * `maxContains` is passed. Those keywords are not walked, and a schema with a reference (`$ref`,
 * `$dynamicRef`, `$recursiveRef`) anywhere under one of them is left as listed, because the
 * reference may reach a definition or property the walk would loosen.
 */
import {
  isJsonSchemaObject,
  type JsonSchemaObject,
  type MutableJsonSchema,
} from '../json-schema-object'

/** Keywords whose value maps names to subschemas. */
const SUBSCHEMA_MAP_KEYWORDS = [
  'properties',
  'patternProperties',
  'dependentSchemas',
  'dependencies',
  '$defs',
  'definitions',
] as const
/** Keywords whose value is one subschema or a list of them. */
const SUBSCHEMA_KEYWORDS = [
  'items',
  'prefixItems',
  'additionalItems',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'anyOf',
  'allOf',
  'then',
  'else',
] as const
/** Keywords where a looser subschema can refuse a call; never walked. */
const UNSAFE_KEYWORDS = new Set(['if', 'not', 'oneOf', 'contains'])
const REFERENCE_KEYWORDS = ['$ref', '$dynamicRef', '$recursiveRef'] as const
/** Server schemas are parsed JSON, so they are trees; this only bounds a pathological depth. */
const MAX_DEPTH = 64

/**
 * Whether a reference sits anywhere under an unsafe keyword. Every key counts as a keyword, so a
 * property named `not` also counts: a false positive only leaves the schema as listed. Past
 * `MAX_DEPTH` the answer is yes, for the same reason.
 */
function hasReferenceUnderUnsafeKeyword(value: unknown, unsafe: boolean, depth: number): boolean {
  if (depth > MAX_DEPTH) return true
  if (Array.isArray(value)) {
    return value.some((member) => hasReferenceUnderUnsafeKeyword(member, unsafe, depth + 1))
  }
  if (!isJsonSchemaObject(value)) return false
  if (unsafe && REFERENCE_KEYWORDS.some((keyword) => Object.hasOwn(value, keyword))) return true
  return Object.entries(value).some(([keyword, member]) =>
    hasReferenceUnderUnsafeKeyword(member, unsafe || UNSAFE_KEYWORDS.has(keyword), depth + 1),
  )
}

function hasOwnDefault(property: unknown) {
  return isJsonSchemaObject(property) && Object.hasOwn(property, 'default')
}

/** `node` with every changed keyword replaced; `node` itself when nothing changed. */
function withChanges(node: JsonSchemaObject, changes: ReadonlyMap<string, unknown>) {
  if (changes.size === 0) return node
  const next: MutableJsonSchema = { ...node }
  for (const [keyword, value] of changes) {
    if (value === undefined) delete next[keyword]
    else next[keyword] = value
  }
  return next
}

interface Walk {
  readonly repairs: string[]
  readonly depth: number
}

function walkMap(map: JsonSchemaObject, pointer: string, walk: Walk) {
  const changes = new Map<string, unknown>()
  for (const [name, subschema] of Object.entries(map)) {
    const repaired = walkSchema(subschema, `${pointer}/${name}`, walk)
    if (repaired !== subschema) changes.set(name, repaired)
  }
  return withChanges(map, changes)
}

function walkSubschemas(value: unknown, pointer: string, walk: Walk) {
  if (!Array.isArray(value)) return walkSchema(value, pointer, walk)
  const members: readonly unknown[] = value
  const repaired = members.map((member, index) =>
    walkSchema(member, `${pointer}/${String(index)}`, walk),
  )
  return repaired.some((member, index) => member !== members[index]) ? repaired : members
}

/** The `required` list without the properties that have a default; `undefined` when none is left. */
function requiredWithoutDefaults(node: JsonSchemaObject, pointer: string, walk: Walk) {
  const { required, properties } = node
  if (!Array.isArray(required) || !isJsonSchemaObject(properties)) return node.required
  const kept = required.filter((key: unknown) => {
    if (typeof key !== 'string' || !hasOwnDefault(properties[key])) return true
    walk.repairs.push(`made ${pointer}/properties/${key} optional: it has a default`)
    return false
  })
  if (kept.length === required.length) return node.required
  // An empty list is left out, as the provider repair does.
  return kept.length > 0 ? kept : undefined
}

function walkSchema(schema: unknown, pointer: string, walk: Walk): unknown {
  if (!isJsonSchemaObject(schema) || walk.depth >= MAX_DEPTH) return schema
  const nested = { repairs: walk.repairs, depth: walk.depth + 1 }
  const changes = new Map<string, unknown>()
  for (const keyword of SUBSCHEMA_MAP_KEYWORDS) {
    const map = schema[keyword]
    if (!isJsonSchemaObject(map)) continue
    const repaired = walkMap(map, `${pointer}/${keyword}`, nested)
    if (repaired !== map) changes.set(keyword, repaired)
  }
  for (const keyword of SUBSCHEMA_KEYWORDS) {
    const value = schema[keyword]
    if (value === undefined) continue
    const repaired = walkSubschemas(value, `${pointer}/${keyword}`, nested)
    if (repaired !== value) changes.set(keyword, repaired)
  }
  const required = requiredWithoutDefaults(schema, pointer, walk)
  if (required !== schema.required) changes.set('required', required)
  return withChanges(schema, changes)
}

/**
 * `schema` with each property that has a default left out of its object's `required`, at the root
 * and in every nested object schema (`properties`, `items`, `anyOf`/`allOf`, `then`/`else`,
 * `$defs`, ...; every subschema keyword but `if`, `not`, `oneOf` and `contains`). A schema with a
 * reference under one of those four is returned as listed.
 * Pure: a changed level is copied, and `schema` itself is returned when nothing changed.
 */
export function withDefaultedPropertiesOptional(schema: unknown) {
  const repairs: string[] = []
  if (hasReferenceUnderUnsafeKeyword(schema, false, 0)) return { schema, repairs }
  const repaired = walkSchema(schema, '#', { repairs, depth: 0 })
  return { schema: repaired, repairs }
}
