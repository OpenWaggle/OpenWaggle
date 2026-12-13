import { Schema, SchemaCheck } from '../schema'

export const migrationIdentitySchema = Schema.Struct({
  id: Schema.Int.pipe(Schema.check(SchemaCheck.positive())),
  name: Schema.NonEmptyString,
})
