import { TERMINAL } from '@shared/constants/resource-limits'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { type DecodingSchema, decodeUnknownOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { terminalInputIncarnationSchema } from '@shared/schemas/terminal'
import {
  terminalOpenInputSchema as sharedTerminalOpenInputSchema,
  terminalDimensionFields,
  terminalIdSchema,
  terminalOwnerKeySchema,
} from '@shared/schemas/terminal-requests'
import * as Effect from 'effect/Effect'
import { TerminalRequestInvalidError } from '../ports/terminal-service'
import { platformPath } from '../platform/platform-services'

/** The shared open input, with the absolute Working path only Node can check here. */
export const terminalOpenInputSchema = sharedTerminalOpenInputSchema.pipe(
  Schema.check(
    Schema.makeFilter(
      (input) =>
        platformPath().isAbsolute(input.cwd) || {
          path: ['cwd'],
          issue: 'Terminal Working path must be absolute.',
        },
    ),
  ),
)

export const terminalResizeSchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
  ...terminalDimensionFields,
})

export const terminalOwnerSchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
})

export const terminalCloseSchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
  deleteHistory: Schema.Boolean,
})

export const terminalInputReleaseSchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
  incarnation: Schema.optionalKey(terminalInputIncarnationSchema),
})

export const terminalOwnerMigrationSchema = Schema.Struct({
  fromOwnerKey: terminalOwnerKeySchema,
  toOwnerKey: terminalOwnerKeySchema,
})

export const terminalOutputAckSchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
  outputGeneration: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
  ),
  endOffset: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
  ),
})

export const terminalWriteSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(TERMINAL.MAX_PROJECT_ACTION_INPUT_BYTES)),
  Schema.check(
    Schema.makeFilter((data) => utf8ByteLength(data) <= TERMINAL.MAX_PROJECT_ACTION_INPUT_BYTES, {
      message: 'Terminal input exceeds the byte limit.',
    }),
  ),
)

/** A named refusal, so a bad argument never surfaces as an unknown Host failure. */
export function decodeTerminalRequest<A>(schema: DecodingSchema<A>, value: unknown) {
  return Effect.try({
    try: () => decodeUnknownOrThrow(schema, value),
    catch: (error) =>
      new TerminalRequestInvalidError(error instanceof Error ? error.message : String(error)),
  })
}
