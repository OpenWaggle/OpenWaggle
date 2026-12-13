import { Schema, SchemaCheck } from '@shared/schema'
import {
  isNonBlankSessionTitle,
  SESSION_TITLE_MAX_LENGTH,
  SESSION_TITLE_MIN_LENGTH,
} from '@shared/session-title'

export const sessionTitleSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(SESSION_TITLE_MIN_LENGTH)),
  Schema.check(SchemaCheck.maxLength(SESSION_TITLE_MAX_LENGTH)),
  Schema.check(
    Schema.makeFilter(
      (title) => isNonBlankSessionTitle(title) || 'Session title must not be blank.',
    ),
  ),
)
