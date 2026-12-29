/**
 * List checks of the Usage statistics contract that ./validation.ts shares: the generic string
 * list and the `package-list` of `visualization.shown` (ADR 0111). Dependency-free and alias-free.
 */
import { USAGE_STATISTICS_MAX_IDENTIFIER_LENGTH, USAGE_STATISTICS_MAX_LIST_ITEMS } from './contract'

/**
 * `name`, `scope/name`, either with `@version`: a lowercase public package name (each part up to
 * 64 characters) and an exact version of up to three numbers with an optional prerelease tag.
 */
const PACKAGE_PATTERN =
  /^[a-z0-9][a-z0-9._-]{0,63}(?:\/[a-z0-9][a-z0-9._-]{0,63})?(?:@\d+(?:\.\d+){0,2}(?:-[a-z0-9.]+)?)?$/u

export function isStringList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length <= USAGE_STATISTICS_MAX_LIST_ITEMS &&
    value.every((item) => typeof item === 'string') &&
    new Set(value).size === value.length
  )
}

function isPackage(value: string) {
  return value.length <= USAGE_STATISTICS_MAX_IDENTIFIER_LENGTH && PACKAGE_PATTERN.test(value)
}

/** A reason when `value` is not a list of package names with optional exact versions. */
export function packageListError(value: unknown) {
  return isStringList(value) && value.every(isPackage)
    ? undefined
    : 'expected a list of package names with optional versions'
}
