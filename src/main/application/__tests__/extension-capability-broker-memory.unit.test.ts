import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionInvokeFailureCode,
  ExtensionInvokeResult,
} from '@shared/types/extension-broker'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { makeInMemoryExtensionMemoryProviderRegistry } from '../../adapters/extensions/in-memory-extension-memory-provider-registry'
import {
  type ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistry,
  extensionMemoryProviderKey,
} from '../../ports/extension-memory-provider-registry'
import { makeExpectBrokerFailure } from './extension-capability-broker-assertions'
import {
  BROKER_CONTRIBUTION_ID,
  BROKER_EXTENSION_ID,
  makeBrokerHarness,
  makeProjectInvocation,
  TIMESTAMP,
} from './extension-capability-broker-test-utils'
import { makeLifecycle, makePackage } from './extension-contribution-registry-test-utils'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER
const OTHER_EXTENSION_ID = 'other-extension'
const expectBrokerFailure = makeExpectBrokerFailure(TIMESTAMP)

function expectFailure(
  result: ExtensionInvokeResult,
  code: ExtensionInvokeFailureCode,
  message: string | RegExp,
) {
  expectBrokerFailure(result, code)
  expect(result.ok ? '' : result.error.message).toMatch(message)
}

const MEMORY_PROVIDERS = [
  { id: 'notebook', name: 'Notebook', storageKind: 'local', scopes: ['personal'] },
  { id: 'handbook', name: 'Handbook', storageKind: 'local', scopes: ['personal'], readOnly: true },
] as const

/**
 * A package whose one contribution is bound to `openwaggle.host.context`, as a settings section
 * bound to `openwaggle.sqlite` is: `openwaggle.memory` is no capability the manifest declares.
 */
function brokerPackage(input: { readonly memoryProviders: boolean }) {
  return makePackage({
    id: BROKER_EXTENSION_ID,
    name: 'Broker Extension',
    scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
    capabilities: [{ id: CAPABILITY.HOST_CONTEXT, methods: [METHOD.GET_SCOPE], scopes: ['app'] }],
    contributions: {
      commands: [
        {
          id: BROKER_CONTRIBUTION_ID,
          title: 'Run Broker',
          capability: CAPABILITY.HOST_CONTEXT,
          method: METHOD.GET_SCOPE,
        },
      ],
      ...(input.memoryProviders ? { memoryProviders: MEMORY_PROVIDERS } : {}),
    },
  })
}

function notifyInvocation(payload: unknown = {}) {
  return makeProjectInvocation({
    capability: CAPABILITY.MEMORY,
    method: METHOD.NOTIFY_CHANGED,
    scope: { kind: 'app' },
    payload,
  })
}

/** The registry the broker reaches, with a provider each for this extension and another one. */
function memoryHarness(input: {
  readonly memoryProviders: boolean
  readonly withRegistry?: false
}) {
  const registry = makeInMemoryExtensionMemoryProviderRegistry()
  const events: ExtensionMemoryProviderChangeEvent[] = []
  for (const [extensionId, providerId] of [
    [BROKER_EXTENSION_ID, 'notebook'],
    [BROKER_EXTENSION_ID, 'handbook'],
    [OTHER_EXTENSION_ID, 'notebook'],
  ] as const) {
    registry.register({
      key: extensionMemoryProviderKey(extensionId, providerId),
      extensionId,
      extensionName: extensionId,
      providerId,
      packageScope: 'global',
      definition: {
        id: providerId,
        name: providerId,
        storageKind: 'local',
        scopes: ['personal'],
        readOnly: true,
        list: () => Promise.resolve({ notes: [] }),
        search: () => Promise.resolve({ results: [] }),
      },
    })
  }
  registry.subscribe((event) => events.push(event))
  const extensionPackage = brokerPackage({ memoryProviders: input.memoryProviders })
  const harness = makeBrokerHarness({
    packages: [extensionPackage],
    lifecycles: [makeLifecycle(extensionPackage)],
    ...(input.withRegistry === false
      ? {}
      : { extraLayer: Layer.succeed(ExtensionMemoryProviderRegistry, registry) }),
  })
  return { harness, events }
}

describe('openwaggle.memory through the broker', () => {
  it('lets an extension that declares memoryProviders notify without declaring a capability', async () => {
    const { harness, events } = memoryHarness({ memoryProviders: true })

    const result = await harness.run(notifyInvocation({ providerId: 'notebook' }))

    expect(result).toMatchObject({
      ok: true,
      value: {
        extensionId: BROKER_EXTENSION_ID,
        contributionId: BROKER_CONTRIBUTION_ID,
        capability: CAPABILITY.MEMORY,
        method: METHOD.NOTIFY_CHANGED,
        notified: true,
      },
    })
    // Only this extension's notebook: not its handbook, and not the other extension's notebook.
    expect(events).toEqual([
      {
        kind: 'notes-changed',
        key: extensionMemoryProviderKey(BROKER_EXTENSION_ID, 'notebook'),
        extensionId: BROKER_EXTENSION_ID,
      },
    ])
  })

  it('notifies every provider of the extension, and no other extension, without a providerId', async () => {
    const { harness, events } = memoryHarness({ memoryProviders: true })

    expect((await harness.run(notifyInvocation())).ok).toBe(true)

    expect(events.map((event) => event.key)).toEqual([
      extensionMemoryProviderKey(BROKER_EXTENSION_ID, 'notebook'),
      extensionMemoryProviderKey(BROKER_EXTENSION_ID, 'handbook'),
    ])
  })

  it('refuses an extension whose manifest declares no memoryProviders', async () => {
    const { harness, events } = memoryHarness({ memoryProviders: false })

    expectFailure(
      await harness.run(notifyInvocation()),
      FAILURE_CODE.UNDECLARED_CAPABILITY,
      /declares no contributions\.memoryProviders/u,
    )
    expect(events).toEqual([])
  })

  it('refuses an unknown method and an invalid providerId', async () => {
    const { harness, events } = memoryHarness({ memoryProviders: true })

    expectFailure(
      await harness.run({ ...notifyInvocation(), method: 'register' }),
      FAILURE_CODE.UNSUPPORTED_METHOD,
      /register/u,
    )
    expectFailure(
      await harness.run(notifyInvocation({ providerId: '' })),
      FAILURE_CODE.INVALID_PAYLOAD,
      /Invalid extension Memory payload/u,
    )
    expect(events).toEqual([])
  })

  it('answers unsupported-capability where the runtime has no provider registry', async () => {
    const { harness } = memoryHarness({ memoryProviders: true, withRegistry: false })

    expectFailure(
      await harness.run(notifyInvocation()),
      FAILURE_CODE.UNSUPPORTED_CAPABILITY,
      /not available in this runtime/u,
    )
  })
})
