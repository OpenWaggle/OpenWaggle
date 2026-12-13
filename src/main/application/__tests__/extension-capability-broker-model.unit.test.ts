import { SchemaParse } from '@shared/schema'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import {
  extensionRuntimeRegisterContributionPayloadSchema,
  extensionSessionResourcesListPayloadSchema,
  extensionSettingsUpdatePayloadSchema,
  extensionSettingsUpdateSettingPayloadSchema,
} from '@shared/schemas/extension-broker'
import { extensionDocsDiscoverPayloadSchema } from '@shared/schemas/extension-broker-docs'
import * as Result from 'effect/Result'
import { describe, expect, it } from 'vitest'
import { normalizeInput } from '../extension-capability-broker-model'

// postMessage and Electron IPC keep a key whose value is undefined, and the exact optional payload
// schemas refuse it, so the broker drops such keys before it decodes a payload.
const PAYLOADS = [
  {
    kind: 'resources.list cursor and limit',
    decode: SchemaParse.decodeUnknownResult(extensionSessionResourcesListPayloadSchema),
    payload: { cursor: undefined, limit: undefined },
    expected: {},
  },
  {
    kind: 'docs.discover',
    decode: SchemaParse.decodeUnknownResult(extensionDocsDiscoverPayloadSchema),
    payload: { projectPaths: undefined, includeExtensions: true },
    expected: { includeExtensions: true },
  },
  {
    kind: 'settings.update',
    decode: SchemaParse.decodeUnknownResult(extensionSettingsUpdatePayloadSchema),
    payload: { selectedModel: undefined, favoriteModels: ['openai/gpt-5.5'] },
    expected: { favoriteModels: ['openai/gpt-5.5'] },
  },
  {
    kind: 'settings.updateModelPreferences',
    decode: SchemaParse.decodeUnknownResult(extensionSettingsUpdateSettingPayloadSchema),
    payload: {
      key: OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY.MODEL_PREFERENCES,
      value: {
        selectedModel: 'openai/gpt-5.5',
        enabledModels: undefined,
        thinkingLevel: undefined,
      },
    },
    expected: {
      key: OPENWAGGLE_EXTENSION_BROKER.SETTING_KEY.MODEL_PREFERENCES,
      value: { selectedModel: 'openai/gpt-5.5' },
    },
  },
  {
    kind: 'runtime.registerContribution',
    decode: SchemaParse.decodeUnknownResult(extensionRuntimeRegisterContributionPayloadSchema),
    payload: {
      family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.COMMANDS,
      contribution: {
        id: 'sample.run',
        title: 'Run sample',
        category: undefined,
        target: { projectPaths: ['/tmp/project'], sessionIds: undefined },
      },
    },
    expected: {
      family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.COMMANDS,
      contribution: {
        id: 'sample.run',
        title: 'Run sample',
        target: { projectPaths: ['/tmp/project'] },
      },
    },
  },
]

function invocationWith(payload: unknown) {
  return {
    extensionId: 'sample-extension',
    contributionId: 'sample.contribution',
    capability: 'openwaggle.sample',
    method: 'sample',
    scope: { kind: 'app' },
    payload,
  } as const
}

describe('normalizeInput', () => {
  it.each(PAYLOADS)(
    'drops explicit-undefined keys from a $kind payload so its schema accepts it',
    ({ decode, payload, expected }) => {
      const normalized = Result.getOrThrow(normalizeInput(invocationWith(payload)))

      expect(decode(payload)._tag).toBe('Failure')
      expect(normalized.payload).toStrictEqual(expected)
      expect(decode(normalized.payload)).toStrictEqual(Result.succeed(expected))
    },
  )

  it('drops explicit-undefined keys from objects inside arrays and keeps the array items', () => {
    const payload = { items: [{ id: 'a', note: undefined }, null, 'b'] }

    expect(Result.getOrThrow(normalizeInput(invocationWith(payload))).payload).toStrictEqual({
      items: [{ id: 'a' }, null, 'b'],
    })
  })

  it('keeps no payload key when the payload itself is undefined', () => {
    expect(Result.getOrThrow(normalizeInput(invocationWith(undefined)))).not.toHaveProperty(
      'payload',
    )
  })

  it('gives the invocation without its payload when an array inside it contains itself', () => {
    const items: unknown[] = []
    items.push(items)

    expect(normalizeInput(invocationWith({ items }))).toStrictEqual(
      Result.fail(Result.getOrThrow(normalizeInput(invocationWith(undefined)))),
    )
  })

  it('keeps an object the payload holds twice, which is not a cycle', () => {
    const shared = { id: 'a', note: undefined }
    const payload = { first: shared, second: [shared] }

    expect(Result.getOrThrow(normalizeInput(invocationWith(payload))).payload).toStrictEqual({
      first: { id: 'a' },
      second: [{ id: 'a' }],
    })
  })
})
