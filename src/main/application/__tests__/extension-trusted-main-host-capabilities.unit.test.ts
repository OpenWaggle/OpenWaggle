import path from 'node:path'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { defineMemoryProvider } from '@shared/extension-sdk'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeBetterSqliteExtensionSqliteHost } from '../../adapters/extensions/better-sqlite-extension-sqlite-host'
import { makeInMemoryExtensionMemoryProviderRegistry } from '../../adapters/extensions/in-memory-extension-memory-provider-registry'
import type {
  TrustedMainExtensionContext,
  TrustedMainExtensionModuleLoader,
} from '../../extensions/trusted-main-runtime'
import { runPlatformEffect } from '../../platform/platform-services'
import {
  type ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistry,
} from '../../ports/extension-memory-provider-registry'
import { ExtensionSqliteHost } from '../../ports/extension-sqlite-host'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  activateTrustedMainExtensionsForProject,
  clearTrustedMainExtensionActivationsForTests,
  deactivateTrustedMainExtensionPackage,
  reconcileTrustedMainExtensionsForProject,
} from '../extension-trusted-main-activation-service'
import {
  makeTrustedMainActivationHarness,
  makeTrustedMainLifecycle,
  makeTrustedMainPackage,
  TRUSTED_MAIN_TEST_PROJECT_PATH,
} from './extension-trusted-main-activation-test-utils'

const SQLITE_METHODS = [
  OPENWAGGLE_EXTENSION_BROKER.METHOD.OPEN,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.QUERY,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.GET,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.RUN,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.TRANSACTION,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.MIGRATE,
  OPENWAGGLE_EXTENSION_BROKER.METHOD.CLOSE,
]

const vault = defineMemoryProvider({
  id: 'vault',
  name: 'Vault',
  storageKind: 'local',
  scopes: ['personal'],
  readOnly: true,
  list: async () => ({ notes: [] }),
  search: async () => ({ results: [] }),
})

/** The Host services a running app provides, as instances the test can look into. */
async function hostServices() {
  const registry = makeInMemoryExtensionMemoryProviderRegistry()
  const root = path.join(await temporaryTestDirectory('ow-trusted-sqlite-'), 'extension-data')
  const fileSystem = await runPlatformEffect(FileSystem.FileSystem.use((fs) => Effect.succeed(fs)))
  const sqlite = makeBetterSqliteExtensionSqliteHost({ root, fileSystem })
  const layer = Layer.mergeAll(
    Layer.succeed(ExtensionMemoryProviderRegistry, ExtensionMemoryProviderRegistry.of(registry)),
    Layer.succeed(ExtensionSqliteHost, sqlite.host),
  )
  return { registry, layer, closeAll: () => Effect.runPromise(sqlite.closeAll) }
}

function loaderOf(activate: (context: TrustedMainExtensionContext) => void | Promise<void>) {
  const loader: TrustedMainExtensionModuleLoader = async (extensionPackage) => ({
    entryPath: `${extensionPackage.packagePath}/dist/main.mjs`,
    module: {
      activate: async (context) => {
        await activate(context)
        return undefined
      },
    },
  })
  return loader
}

describe('trusted main Host capabilities', () => {
  beforeEach(() => {
    clearTrustedMainExtensionActivationsForTests()
  })

  it('registers Memory providers through context.sdk.memory and removes them with the extension', async () => {
    const host = await hostServices()
    const extensionPackage = makeTrustedMainPackage({ id: 'obsidian' })
    const harness = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    const events: ExtensionMemoryProviderChangeEvent[] = []
    host.registry.subscribe((event) => events.push(event))
    let stopSecond = () => {}
    let notify = (_providerId?: string) => {}
    const loadModule = loaderOf((context) => {
      const memory = context.sdk.memory
      if (memory === undefined) throw new Error('sdk.memory is missing')
      memory.registerProvider(vault)
      stopSecond = memory.registerProvider({ ...vault, id: 'team', name: 'Team' })
      notify = memory.notifyChanged
    })
    const layer = Layer.mergeAll(harness.layer, host.layer)

    await Effect.runPromise(
      activateTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(layer)),
    )

    expect(host.registry.listRegistered()).toMatchObject([
      {
        key: 'ext:obsidian/vault',
        extensionId: 'obsidian',
        extensionName: 'obsidian',
        providerId: 'vault',
        packageScope: 'project',
        projectPath: TRUSTED_MAIN_TEST_PROJECT_PATH,
        definition: { id: 'vault' },
      },
      { key: 'ext:obsidian/team' },
    ])

    notify('vault')
    stopSecond()
    expect(events.map((event) => `${event.kind}:${event.key ?? ''}`)).toEqual([
      'registered:ext:obsidian/vault',
      'registered:ext:obsidian/team',
      'notes-changed:ext:obsidian/vault',
      'unregistered:ext:obsidian/team',
    ])

    await Effect.runPromise(
      deactivateTrustedMainExtensionPackage(extensionPackage).pipe(Effect.provide(layer)),
    )
    expect(host.registry.listRegistered()).toEqual([])
    // A late call from a stopped extension registers nothing.
    notify('vault')
    expect(events.at(-1)?.kind).toBe('unregistered')
  })

  it('removes the providers of an extension a project turned off, when the project is reconciled', async () => {
    const host = await hostServices()
    const extensionPackage = makeTrustedMainPackage({ id: 'obsidian' })
    const loadModule = loaderOf((context) => {
      context.sdk.memory?.registerProvider(vault)
    })
    const running = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    await Effect.runPromise(
      reconcileTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(Layer.mergeAll(running.layer, host.layer))),
    )
    expect(host.registry.listRegistered()).toHaveLength(1)

    const off = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage, { enabled: false })],
    })
    await Effect.runPromise(
      reconcileTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(Layer.mergeAll(off.layer, host.layer))),
    )

    expect(host.registry.listRegistered()).toEqual([])
  })

  it('refuses a provider definition that cannot run, and keeps none from a failed activation', async () => {
    const host = await hostServices()
    const extensionPackage = makeTrustedMainPackage({ id: 'sloppy' })
    const harness = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    const problems: string[] = []
    const loadModule = loaderOf((context) => {
      const memory = context.sdk.memory
      if (memory === undefined) throw new Error('sdk.memory is missing')
      const attempt = (definition: unknown) => {
        try {
          // The check guards authors who are not using the SDK's types.
          Reflect.apply(memory.registerProvider, undefined, [definition])
        } catch (error) {
          problems.push(error instanceof Error ? error.message : String(error))
        }
      }
      attempt({ ...vault, id: '  ' })
      attempt({ ...vault, search: undefined })
      attempt({ ...vault, readOnly: false })
      attempt({ ...vault, readOnly: false, save: async () => ({}) })
      memory.registerProvider(vault)
      throw new Error('activation failed after registering')
    })

    const results = await Effect.runPromise(
      activateTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(Layer.mergeAll(harness.layer, host.layer))),
    )

    expect(problems).toEqual([
      'A Memory provider needs a non-empty string id.',
      'Memory provider "vault" must implement search.',
      'Memory provider "vault" is read-write, so it must implement save and delete (or set readOnly: true).',
      'Memory provider "vault" is read-write, so it must implement delete (or set readOnly: true).',
    ])
    expect(results).toMatchObject([{ extensionId: 'sloppy', status: 'failed' }])
    expect(host.registry.listRegistered()).toEqual([])
  })

  it('has no sdk.memory where the runtime keeps no registry', async () => {
    const extensionPackage = makeTrustedMainPackage({ id: 'obsidian' })
    const harness = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    let memory: unknown = 'unset'
    const loadModule = loaderOf((context) => {
      memory = context.sdk.memory
    })

    await Effect.runPromise(
      activateTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(harness.layer)),
    )

    expect(memory).toBeUndefined()
  })

  it('opens a database through context.sdk.sqlite when declared, and closes it on deactivate', async () => {
    const host = await hostServices()
    const extensionPackage = makeTrustedMainPackage({
      id: 'indexer',
      capabilities: [
        {
          id: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
          methods: SQLITE_METHODS,
          scopes: ['app'],
        },
      ],
    })
    const harness = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    let database:
      | Awaited<ReturnType<NonNullable<TrustedMainExtensionContext['sdk']['sqlite']>['open']>>
      | undefined
    const loadModule = loaderOf(async (context) => {
      database = await context.sdk.sqlite?.open('index')
      await database?.migrate([{ version: 1, sql: 'CREATE TABLE doc (path TEXT PRIMARY KEY)' }])
      await database?.run('INSERT INTO doc VALUES (?)', ['a.md'])
    })
    const layer = Layer.mergeAll(harness.layer, host.layer)

    await Effect.runPromise(
      activateTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(layer)),
    )
    expect(await database?.query('SELECT path FROM doc')).toEqual([{ path: 'a.md' }])

    await Effect.runPromise(
      deactivateTrustedMainExtensionPackage(extensionPackage).pipe(Effect.provide(layer)),
    )
    await expect(database?.query('SELECT path FROM doc')).rejects.toMatchObject({
      message: expect.stringMatching(/unknown or closed/u),
    })
    await host.closeAll()
  })

  it('keeps sqlite and embeddings behind the manifest declaration', async () => {
    const host = await hostServices()
    const extensionPackage = makeTrustedMainPackage({ id: 'undeclared' })
    const harness = makeTrustedMainActivationHarness({
      packages: [extensionPackage],
      lifecycles: [makeTrustedMainLifecycle(extensionPackage)],
    })
    const failures: string[] = []
    const loadModule = loaderOf(async (context) => {
      for (const attempt of [
        () => context.sdk.sqlite?.open('index'),
        () => context.sdk.embeddings?.info(),
      ]) {
        await attempt()?.catch((error: unknown) => {
          failures.push(
            error instanceof Error && 'code' in error
              ? String(error.code)
              : 'not a capability error',
          )
        })
      }
    })

    await Effect.runPromise(
      activateTrustedMainExtensionsForProject(TRUSTED_MAIN_TEST_PROJECT_PATH, {
        loadModule,
      }).pipe(Effect.provide(Layer.mergeAll(harness.layer, host.layer))),
    )

    expect(failures).toEqual(['undeclared-capability', 'undeclared-capability'])
    await host.closeAll()
  })
})
