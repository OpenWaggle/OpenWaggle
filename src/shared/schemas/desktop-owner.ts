import { Schema, SchemaCheck } from '../schema'
import { DESKTOP_FENCE_IDENTIFIER_LENGTH } from './desktop-fence'

const identifier = Schema.NonEmptyString.pipe(
  Schema.check(SchemaCheck.maxLength(DESKTOP_FENCE_IDENTIFIER_LENGTH)),
)

export const desktopOwnerRecordSchema = Schema.Struct({
  guiInstanceId: identifier,
  hostInstanceId: identifier,
  state: Schema.Literals(['active', 'closed']),
})
