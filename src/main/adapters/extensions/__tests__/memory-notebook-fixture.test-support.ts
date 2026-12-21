import { rm } from 'node:fs/promises'
import path from 'node:path'
import type { ExtensionEmbeddingsInfo, MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { createExtensionBrokerSdkFromInvoke, type ExtensionSdkInvoke } from '@shared/extension-sdk'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { installExtensionQaFixture } from '../../../../../scripts/extension-qa-fixtures'
import {
  activateTrustedMainExtensionsForProject,
  clearTrustedMainExtensionActivationsForTests,
  deactivateTrustedMainExtensionPackage,
} from '../../../application/extension-trusted-main-activation-service'
import { routeSqliteCapability } from '../../../application/extension-capability-broker-sqlite'
import {
  makeTrustedMainActivationHarness,
  makeTrustedMainLifecycle,
} from '../../../application/__tests__/extension-trusted-main-activation-test-utils'
import type { DiscoveredExtensionPackage } from '../../../extensions/types'
import { appPaths } from '../../../host-shell/app-paths'
import { ExtensionEmbeddingsHost } from '../../../ports/extension-embeddings-host'
import {
  type ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistry,
  extensionMemoryProviderKey,
} from '../../../ports/extension-memory-provider-registry'
import { ExtensionHostServicesLive } from '../../../runtime-extension-host-services'
import { removeTemporaryEntries } from '../../../test-support/temporary-test-directory'
import { discoverExtensionPackages } from '../discovery'

export const MEMORY_NOTEBOOK_ID = 'openwaggle-memory-notebook'
export const NOTEBOOK_KEY = extensionMemoryProviderKey(MEMORY_NOTEBOOK_ID, 'notebook')
export const HANDBOOK_KEY = extensionMemoryProviderKey(MEMORY_NOTEBOOK_ID, 'handbook')

const TRUSTED_MAIN_STAGING_PREFIX = 'openwaggle-trusted-main-'
const NOTEBOOK_SETTINGS_SECTION_ID = 'notebook.settings'
const FAKE_MODEL_ID = 'fake-e5'
const FAKE_DIMENSIONS = 32

/** A vector of character counts, so texts that share letters sit close together. */
function fakeVector(text: string) {
  const vector = Array.from({ length: FAKE_DIMENSIONS }, () => 0)
  for (const character of text.toLowerCase()) {
    const slot = (character.codePointAt(0) ?? 0) % FAKE_DIMENSIONS
    vector[slot] = (vector[slot] ?? 0) + 1
  }
  return vector
}

/** Stands in for OpenWaggle's local embedding model, ready or missing as the test sets it. */
export function fakeEmbeddings() {
  const state = { available: true, embedCalls: 0 }
  const missing: ExtensionEmbeddingsInfo = { available: false, state: 'missing' }
  const layer = Layer.succeed(ExtensionEmbeddingsHost, {
    info: () =>
      Effect.sync(() =>
        state.available
          ? { available: true, modelId: FAKE_MODEL_ID, dimensions: FAKE_DIMENSIONS }
          : missing,
      ),
    embed: (request) =>
      Effect.sync(() => {
        if (!state.available) return missing
        state.embedCalls += 1
        return {
          available: true,
          modelId: FAKE_MODEL_ID,
          dimensions: FAKE_DIMENSIONS,
          vectors: request.texts.map(fakeVector),
        }
      }),
  })
  return { state, layer }
}

/**
 * The fixture built as `bun run extension:qa:install` builds it, in a temporary global extension
 * folder, as discovery finds it: the content hash the trusted main loader checks is real.
 */
export async function installMemoryNotebookFixture(globalRootPath: string) {
  await installExtensionQaFixture(MEMORY_NOTEBOOK_ID, path.join(globalRootPath, MEMORY_NOTEBOOK_ID))
  const packages = await discoverExtensionPackages({
    globalRootPath,
    hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
  })
  const [extensionPackage] = packages
  if (extensionPackage === undefined || packages.length !== 1) {
    throw new Error('Expected the Memory Notebook fixture to be the one discovered package.')
  }
  return extensionPackage
}

/**
 * The Host an extension runs in: the real `ExtensionHostServicesLive` (extension storage, the
 * better-sqlite3 databases and the Memory provider registry), with the embedding model faked and
 * the activation service's other ports from the trusted main harness. One runtime, so the
 * registry and the open databases outlive each activation, as they do in the app.
 */
export function memoryNotebookHost(
  extensionPackage: DiscoveredExtensionPackage,
  embeddings: ReturnType<typeof fakeEmbeddings>,
) {
  const harness = makeTrustedMainActivationHarness({
    packages: [extensionPackage],
    lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
  })
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(harness.layer, ExtensionHostServicesLive, embeddings.layer),
  )
  const events: ExtensionMemoryProviderChangeEvent[] = []
  let subscribed = false

  async function registry() {
    return runtime.runPromise(
      Effect.gen(function* () {
        return yield* ExtensionMemoryProviderRegistry
      }),
    )
  }

  /** Activates the fixture through the trusted main activation service, the real module loader. */
  async function activate() {
    clearTrustedMainExtensionActivationsForTests()
    const results = await runtime.runPromise(activateTrustedMainExtensionsForProject(null))
    const [result] = results
    if (result?.status !== 'activated') {
      throw new Error(`The fixture did not activate: ${JSON.stringify(results)}`)
    }
    const registered = await registry()
    if (!subscribed) {
      subscribed = true
      registered.subscribe((event) => events.push(event))
    }
    return registered
  }

  async function provider(key: string) {
    const registered = (await registry()).get(key)
    if (registered === null) throw new Error(`Provider ${key} is not registered.`)
    const definition: MemoryProviderDefinition = registered.definition
    return definition
  }

  /** Stops the fixture (closing its database) and deletes its database files. */
  async function deactivate() {
    await runtime.runPromise(deactivateTrustedMainExtensionPackage(extensionPackage))
    await rm(path.join(appPaths.userData(), 'extension-data', MEMORY_NOTEBOOK_ID), {
      recursive: true,
      force: true,
    })
  }

  /**
   * `sdk.sqlite` as the settings section's frame gets it: the Host's SQLite route for the
   * package, under the section's contribution ID.
   */
  function settingsSectionSqlite() {
    const invoke: ExtensionSdkInvoke = (request) =>
      runtime.runPromise(
        routeSqliteCapability({
          invocation: {
            extensionId: extensionPackage.id,
            contributionId: NOTEBOOK_SETTINGS_SECTION_ID,
            capability: request.capability,
            method: request.method,
            scope: request.scope,
            ...(request.payload === undefined ? {} : { payload: request.payload }),
          },
          packageScope: extensionPackage.scope,
          timestamp: Date.now(),
        }),
      )
    const { sqlite } = createExtensionBrokerSdkFromInvoke(invoke)
    if (sqlite === undefined) throw new Error('The broker SDK has no sqlite.')
    return sqlite
  }

  return {
    runtime,
    events,
    settingsSectionSqlite,
    registry,
    activate,
    provider,
    deactivate,
    async dispose() {
      await runtime.dispose()
      // The trusted main loader stages each package it imports in a folder of its own.
      await removeTemporaryEntries(TRUSTED_MAIN_STAGING_PREFIX)
    },
  }
}
