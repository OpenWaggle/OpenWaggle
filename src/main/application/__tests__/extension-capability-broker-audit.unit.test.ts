import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import type {
  ExtensionInvokeInput,
  ExtensionInvokeSuccessValue,
} from '@shared/types/extension-broker'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { AppLogger } from '../../services/logger-service'
import { auditedFailure, auditedSuccess } from '../extension-capability-broker-audit'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

function invocation(capability: string, method: string) {
  const input: ExtensionInvokeInput = {
    extensionId: 'notes-ext',
    contributionId: 'openwaggle.trusted-main',
    capability,
    method,
    scope: { kind: 'app' },
    payload: {},
  }
  return input
}

/** The levels the audit logged at, in order. */
async function levelsOf(run: Effect.Effect<unknown, never, AppLogger>) {
  const levels: string[] = []
  const at = (level: string) => () => Effect.sync(() => void levels.push(level))
  await Effect.runPromise(
    run.pipe(
      Effect.provide(
        Layer.succeed(AppLogger, {
          debug: at('debug'),
          info: at('info'),
          warn: at('warn'),
          error: at('error'),
        }),
      ),
    ),
  )
  return levels
}

function succeeded(capability: string, method: string) {
  return auditedSuccess({
    invocation: invocation(capability, method),
    // The value is not read by the audit.
    value: fromPartial<ExtensionInvokeSuccessValue>({ extensionId: 'notes-ext' }),
    timestamp: 1,
  })
}

describe('the audit log of extension capability calls', () => {
  it.each([
    [CAPABILITY.SQLITE, METHOD.QUERY],
    [CAPABILITY.SQLITE, METHOD.GET],
    [CAPABILITY.EMBEDDINGS, METHOD.EMBED],
  ])(
    'logs a successful %s %s at debug, since an index runs them in thousands',
    async (capability, method) => {
      expect(await levelsOf(succeeded(capability, method))).toEqual(['debug'])
    },
  )

  it.each([
    [CAPABILITY.SQLITE, METHOD.OPEN],
    [CAPABILITY.SQLITE, METHOD.RUN],
    [CAPABILITY.SQLITE, METHOD.TRANSACTION],
    [CAPABILITY.SQLITE, METHOD.MIGRATE],
    [CAPABILITY.EMBEDDINGS, METHOD.INFO],
    [CAPABILITY.HOST_CONTEXT, METHOD.GET_SCOPE],
  ])('keeps a successful %s %s at info', async (capability, method) => {
    expect(await levelsOf(succeeded(capability, method))).toEqual(['info'])
  })

  it('keeps a refused query at info', async () => {
    const refused = auditedFailure({
      invocation: invocation(CAPABILITY.SQLITE, METHOD.QUERY),
      code: FAILURE_CODE.INVALID_PAYLOAD,
      message: 'No.',
      timestamp: 1,
    })

    expect(await levelsOf(refused)).toEqual(['info'])
  })
})
