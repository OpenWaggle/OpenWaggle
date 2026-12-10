import type { SchemaType } from '@shared/schema'
import type { OAuthFlowStatus } from '@shared/types/auth'
import type { GitActionProgressEvent } from '@shared/types/vcs'
import { describe, expectTypeOf, it } from 'vitest'
import type {
  gitActionProgressEventSchema,
  oauthFlowStatusSchema,
} from '../session-host-machine-events'

type DecodedStatus = SchemaType<typeof oauthFlowStatusSchema>

/** The keys a status of type `Type` may carry, across every variant of that type. */
type VariantKeys<Status, Type> = Status extends { readonly type: Type } ? keyof Status : never

/** Keys a status variant carries that the exact event schema would refuse. */
type KeysTheSchemaRefuses = {
  [Type in OAuthFlowStatus['type']]: Exclude<
    VariantKeys<OAuthFlowStatus, Type>,
    VariantKeys<DecodedStatus, Type>
  >
}[OAuthFlowStatus['type']]

// The window decodes these events exactly, so a field added to the type and not to the schema
// would make it drop every such event without a word (#308).
describe('Session Host machine event schemas', () => {
  it('decode every provider sign-in status the app reports', () => {
    expectTypeOf<OAuthFlowStatus>().toExtend<DecodedStatus>()
    expectTypeOf<KeysTheSchemaRefuses>().toEqualTypeOf<never>()
  })

  it('decode exactly the git action progress type', () => {
    expectTypeOf<SchemaType<typeof gitActionProgressEventSchema>>().toEqualTypeOf<
      Readonly<GitActionProgressEvent>
    >()
  })
})
