import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import { nonEmptyStringSchema } from './broker-schemas-core.js'
import { extensionContributionIdSchema, extensionIdSchema } from './manifest-primitives.js'

/** `providerId` names one of the calling extension's own providers; left out, every one of them. */
export const extensionMemoryNotifyChangedPayloadSchema = Schema.Struct({
  providerId: Schema.optionalKey(nonEmptyStringSchema),
})

export const extensionMemoryNotifyChangedResultSchema = Schema.Struct({
  extensionId: extensionIdSchema,
  contributionId: extensionContributionIdSchema,
  capability: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.MEMORY),
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.NOTIFY_CHANGED),
  notified: Schema.Literal(true),
})
