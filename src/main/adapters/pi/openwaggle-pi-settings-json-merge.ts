import { isDeepStrictEqual } from 'node:util'
import { decodeUnknownOrThrow } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import type { JsonObject, JsonValue } from '@shared/types/json'

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A settings file's JSON object; missing or blank content reads as `{}`. */
export function parseJsonObject(content: string | undefined) {
  if (!content || content.trim().length === 0) {
    return {}
  }
  const parsed: unknown = JSON.parse(content)
  return decodeUnknownOrThrow(jsonObjectSchema, parsed) satisfies JsonObject
}

export function mergeJsonObjects(base: JsonObject, override: JsonObject) {
  const result: JsonObject = { ...base }
  for (const [key, overrideValue] of Object.entries(override)) {
    const baseValue = result[key]
    result[key] =
      isJsonObject(baseValue) && isJsonObject(overrideValue)
        ? mergeJsonObjects(baseValue, overrideValue)
        : overrideValue
  }
  return result
}

/**
 * The values of `next` that `base` does not already provide, so merging the result over `base`
 * gives `next` back. Nested objects keep only their differing keys; arrays and other values are
 * kept whole when they differ, because the merge replaces them. A list `next` dropped becomes
 * `[]`, the only way an override can empty it; other dropped keys cannot be expressed.
 */
export function jsonObjectOverrides(base: JsonObject, next: JsonObject) {
  const overrides: JsonObject = {}
  for (const [key, baseValue] of Object.entries(base)) {
    const listDropped =
      Array.isArray(baseValue) && baseValue.length > 0 && !Object.hasOwn(next, key)
    if (listDropped) overrides[key] = []
  }
  for (const [key, nextValue] of Object.entries(next)) {
    const baseValue = base[key]
    if (isDeepStrictEqual(baseValue, nextValue)) continue
    if (!isJsonObject(baseValue) || !isJsonObject(nextValue)) {
      overrides[key] = nextValue
      continue
    }
    const nested = jsonObjectOverrides(baseValue, nextValue)
    if (Object.keys(nested).length > 0) overrides[key] = nested
  }
  return overrides
}
