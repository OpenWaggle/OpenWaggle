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
 * not resolved, so that property stays required. `if`, `not`, `oneOf` and `contains` are not
 * walked: a looser schema there can refuse a call the listed schema accepts (it changes which branch
 * applies, what is excluded, makes a second `oneOf` branch match, or passes `maxContains`).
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
/** Server schemas are parsed JSON, so they are trees; this only bounds a pathological depth. */
const MAX_DEPTH = 64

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
 * and in every nested object schema (`properties`, `items`, `anyOf`/`oneOf`/`allOf`, `then`/`else`,
 * `$defs`, ...; every subschema keyword but `if`, `not`, `oneOf` and `contains`).
 * Pure: a changed level is copied, and `schema` itself is returned when nothing changed.
 */
export function withDefaultedPropertiesOptional(schema: unknown) {
  const repairs: string[] = []
  const repaired = walkSchema(schema, '#', { repairs, depth: 0 })
  return { schema: repaired, repairs }
}
