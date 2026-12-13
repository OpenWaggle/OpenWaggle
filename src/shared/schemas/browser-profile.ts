import { Schema, SchemaCheck } from '@shared/schema'
import { BROWSER_PROFILE_KINDS, BROWSER_PROFILE_LIMITS } from '@shared/types/browser-profile'

export function isBrowserProfileId(value: string) {
  return (
    (value === value.trim() &&
      value.length > 0 &&
      value.length <= BROWSER_PROFILE_LIMITS.ID_LENGTH &&
      !/[\p{Cc}]/u.test(value)) ||
    'Browser profile ids must be trimmed, non-empty, and contain no control characters.'
  )
}

export const browserProfileIdSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(BROWSER_PROFILE_LIMITS.ID_LENGTH)),
  Schema.check(Schema.makeFilter(isBrowserProfileId)),
)

export const browserProfileNameSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(BROWSER_PROFILE_LIMITS.NAME_LENGTH)),
  Schema.check(
    Schema.makeFilter(
      (name) =>
        (name === name.trim() && !/[\p{Cc}]/u.test(name)) ||
        'Browser profile names must be trimmed and contain no control characters.',
    ),
  ),
)

/** The one source of `BrowserProfile` in `@shared/types/browser-profile`. */
export const browserProfileSchema = Schema.Struct({
  id: browserProfileIdSchema,
  name: browserProfileNameSchema,
  kind: Schema.Literals(BROWSER_PROFILE_KINDS),
})

export const browserProfilesSchema = Schema.Array(browserProfileSchema).pipe(
  Schema.check(SchemaCheck.maxItems(BROWSER_PROFILE_LIMITS.USER_PROFILES)),
)
