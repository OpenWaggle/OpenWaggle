import { ExtensionCapabilityError } from '../capability-error.js'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import type { ExtensionMemoryNotifierSdk } from '../memory.js'
import type { ExtensionSdkInvoke } from '../sdk-types.js'
import {
  extensionMemoryNotifyChangedPayloadSchema,
  extensionMemoryNotifyChangedResultSchema,
} from './broker-schemas-memory.js'
import { toDecodedOperationResult } from './broker-validation.js'
import { formatValidationIssue, validateWithSchema } from './schema.js'

const APP_SCOPE = { kind: 'app' } as const
const MEMORY_CAPABILITY = OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.MEMORY
const NOTIFY_CHANGED = OPENWAGGLE_EXTENSION_BROKER.METHOD.NOTIFY_CHANGED
const MEMORY_PAYLOAD_ERROR = 'Invalid Memory capability request payload.'
const MEMORY_RESULT_ERROR = 'Extension broker returned an invalid Memory capability result.'

/**
 * `context.sdk.memory` for a frame: `notifyChanged` brokered to the Host. A failure (the manifest
 * declares no `contributions.memoryProviders`, say) throws `ExtensionCapabilityError`.
 */
export function createExtensionMemoryNotifierSdk(invoke: ExtensionSdkInvoke) {
  const sdk: ExtensionMemoryNotifierSdk = {
    notifyChanged: async (providerId) => {
      const checked = validateWithSchema(
        extensionMemoryNotifyChangedPayloadSchema,
        providerId === undefined ? {} : { providerId },
      )
      if (!checked.success) {
        throw new ExtensionCapabilityError({
          code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
          capability: MEMORY_CAPABILITY,
          method: NOTIFY_CHANGED,
          message: MEMORY_PAYLOAD_ERROR,
          issues: checked.issues.map(formatValidationIssue),
        })
      }
      const raw = await invoke({
        capability: MEMORY_CAPABILITY,
        method: NOTIFY_CHANGED,
        scope: APP_SCOPE,
        payload: checked.value,
      })
      const decoded = toDecodedOperationResult(
        raw,
        extensionMemoryNotifyChangedResultSchema,
        MEMORY_RESULT_ERROR,
      )
      if (!decoded.ok) {
        throw new ExtensionCapabilityError({
          code: decoded.error.code,
          capability: MEMORY_CAPABILITY,
          method: NOTIFY_CHANGED,
          message: decoded.error.message,
          ...(decoded.error.issues !== undefined ? { issues: decoded.error.issues } : {}),
        })
      }
    },
  }
  return sdk
}
