import { isDeepStrictEqual } from 'node:util'
import type { JsonObject, JsonValue } from '@shared/types/json'

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
 * kept whole when they differ, because the merge replaces them.
 */
export function jsonObjectOverrides(base: JsonObject, next: JsonObject) {
  const overrides: JsonObject = {}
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
