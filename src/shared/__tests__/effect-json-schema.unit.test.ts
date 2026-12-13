import { withExcessPropertiesRefused } from '@openwaggle/extension-sdk/internal/schema-fields'
import { Schema } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { makeJsonSchema } from '../effect-json-schema'

describe('JSON Schema from an Effect schema', () => {
  it('describes a schema that refuses excess properties as the schema it guards', () => {
    const tokens = Schema.Struct({ size: Schema.Number, label: Schema.optionalKey(Schema.String) })
    expect(makeJsonSchema(withExcessPropertiesRefused(tokens), 'jsonSchema7')).toEqual(
      makeJsonSchema(tokens, 'jsonSchema7'),
    )
  })
})
