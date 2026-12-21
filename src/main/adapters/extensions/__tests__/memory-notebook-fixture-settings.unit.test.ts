// @vitest-environment jsdom

import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  ExtensionMainRuntimeContext,
  OpenWaggleExtensionMountContext,
} from '@openwaggle/extension-sdk'
import { fromPartial } from '@total-typescript/shoehorn'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import {
  createExtensionBrokerSdkFromInvoke,
  createOpenWaggleExtensionTheme,
  ExtensionCapabilityError,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { extensionQaFixtureSourcePath } from '../../../../../scripts/extension-qa-fixtures'
import { routeMemoryCapability } from '../../../application/extension-capability-broker-memory'
import { routeSqliteCapability } from '../../../application/extension-capability-broker-sqlite'
import { createTrustedMainMemorySdk } from '../../../extensions/trusted-main-memory-sdk'
import type { DiscoveredExtensionPackage } from '../../../extensions/types'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  type ExtensionMemoryProviderChangeEvent,
  ExtensionMemoryProviderRegistry,
  extensionMemoryProviderKey,
} from '../../../ports/extension-memory-provider-registry'
import {
  ExtensionSqliteHost,
  type ExtensionSqliteHostShape,
} from '../../../ports/extension-sqlite-host'
import { AppLogger, type AppLoggerService } from '../../../services/logger-service'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeBetterSqliteExtensionSqliteHost } from '../better-sqlite-extension-sqlite-host'
import { makeInMemoryExtensionMemoryProviderRegistry } from '../in-memory-extension-memory-provider-registry'

const SIGNAL = new AbortController().signal

const EXTENSION_ID = 'openwaggle-memory-notebook'
const SETTINGS_SECTION_ID = 'notebook.settings'
const PERSONAL = { kind: 'personal' } as const
const NOTEBOOK_KEY = extensionMemoryProviderKey(EXTENSION_ID, 'notebook')

const SILENT_LOGGER: AppLoggerService = {
  debug: () => Effect.void,
  info: () => Effect.void,
  warn: () => Effect.void,
  error: () => Effect.void,
}

type Activate = (context: ExtensionMainRuntimeContext) => Promise<undefined | (() => void)>
type Mount = (context: OpenWaggleExtensionMountContext) => Promise<undefined | (() => void)>

function exported<T>(value: unknown, name: string, guard: (item: unknown) => item is T) {
  const item: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, name) : null
  if (!guard(item)) throw new Error(`The built module must export ${name}.`)
  return item
}

function isActivate(value: unknown): value is Activate {
  return typeof value === 'function'
}

function isMount(value: unknown): value is Mount {
  return typeof value === 'function'
}

const cleanups: (() => unknown)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const MEMORY_PROVIDER_ENTRIES = [
  { id: 'notebook', name: 'Notebook', storageKind: 'local', scopes: ['personal', 'project'] },
] as const

/** The package the Host authorizes: its manifest declares `contributions.memoryProviders`. */
function notebookPackage(declaresMemoryProviders: boolean) {
  return fromPartial<DiscoveredExtensionPackage>({
    id: EXTENSION_ID,
    scope: { kind: 'global' },
    manifest: {
      id: EXTENSION_ID,
      name: 'Memory Notebook',
      ...(declaresMemoryProviders
        ? { contributions: { memoryProviders: MEMORY_PROVIDER_ENTRIES } }
        : {}),
    },
  })
}

/**
 * The fixture's modules, `sdk.sqlite` over the Host's SQLite route for the package, and
 * `sdk.memory.notifyChanged` over its Memory route, with the provider registry both reach.
 */
async function fixtureModules(extensionPackage = notebookPackage(true)) {
  const registry = makeInMemoryExtensionMemoryProviderRegistry()
  const events: ExtensionMemoryProviderChangeEvent[] = []
  const closedHandles: string[] = []
  registry.subscribe((event) => events.push(event))
  const directory = await temporaryTestDirectory('memory-notebook-settings-')
  const fileSystem = await runPlatformEffect(FileSystem.FileSystem.use((fs) => Effect.succeed(fs)))
  const sqlite = makeBetterSqliteExtensionSqliteHost({
    root: path.join(directory, 'extension-data'),
    fileSystem,
  })
  cleanups.push(() => Effect.runPromise(sqlite.closeAll))
  const host: ExtensionSqliteHostShape = {
    ...sqlite.host,
    close: (input) =>
      sqlite.host
        .close(input)
        .pipe(Effect.tap(() => Effect.sync(() => closedHandles.push(input.databaseId)))),
  }
  const sdkFor = (contributionId: string) => {
    const invoke: ExtensionSdkInvoke = (request) => {
      const invocation = {
        extensionId: EXTENSION_ID,
        contributionId,
        capability: request.capability,
        method: request.method,
        scope: request.scope,
        ...(request.payload === undefined ? {} : { payload: request.payload }),
      }
      const timestamp = Date.now()
      const routed =
        request.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.MEMORY
          ? routeMemoryCapability({ invocation, extensionPackage, timestamp })
          : routeSqliteCapability({
              invocation,
              packageScope: { kind: 'global' },
              timestamp,
            })
      return Effect.runPromise(
        routed.pipe(
          Effect.provideService(ExtensionSqliteHost, host),
          Effect.provideService(ExtensionMemoryProviderRegistry, registry),
          Effect.provideService(AppLogger, SILENT_LOGGER),
        ),
      )
    }
    return createExtensionBrokerSdkFromInvoke(invoke)
  }
  // The sources, as the github-issues fixture's tests load them; the bundles are loaded by path in
  // memory-notebook-fixture.integration.test.ts, which the trusted main loader imports.
  const load = (source: string) =>
    import(pathToFileURL(path.join(extensionQaFixtureSourcePath(EXTENSION_ID), source)).href)
  return { sdkFor, load, registry, events, closedHandles, extensionPackage }
}

describe('Memory Notebook settings section', () => {
  it('shows the note count, and Reset notebook empties the notebook and OpenWaggle hears of it', async () => {
    const fixture = await fixtureModules()
    const memory = createTrustedMainMemorySdk({
      extensionPackage: fixture.extensionPackage,
      registry: fixture.registry,
    })
    cleanups.push(memory.dispose)
    const activate = exported(await fixture.load('main/activate.ts'), 'activate', isActivate)
    const mainSdk = { ...fixture.sdkFor('openwaggle.trusted-main') }
    // No embedding model here: the notebook searches lexically.
    Reflect.deleteProperty(mainSdk, 'embeddings')
    const stop = await activate(fromPartial({ sdk: { ...mainSdk, memory: memory.sdk } }))
    if (stop !== undefined) cleanups.push(stop)
    const notebook = fixture.registry.get(NOTEBOOK_KEY)?.definition
    if (notebook === undefined || notebook.readOnly === true) {
      throw new Error('The fixture must register a read-write notebook.')
    }
    for (const id of ['a', 'b']) {
      await notebook.save({
        signal: SIGNAL,
        scope: PERSONAL,
        note: {
          id,
          text: `Note ${id}`,
          load: 'on-demand',
          createdAt: 1,
          updatedAt: 1,
          generatedBy: 'agent',
        },
      })
    }

    const mount = exported(await fixture.load('settings/notebook-settings.ts'), 'mount', isMount)
    const root = document.createElement('div')
    document.body.append(root)
    cleanups.push(() => root.remove())
    const unmount = await mount(
      fromPartial({
        root,
        theme: createOpenWaggleExtensionTheme(),
        contribution: { id: SETTINGS_SECTION_ID, title: 'Notebook', family: 'settingsSections' },
        sdk: fixture.sdkFor(SETTINGS_SECTION_ID),
      }),
    )
    if (unmount !== undefined) cleanups.push(unmount)
    expect(root.textContent).toContain('2 notes in the notebook.')

    const reset = [...root.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reset notebook',
    )
    reset?.click()

    await vi.waitFor(() => {
      expect(root.textContent).toContain('0 notes in the notebook.')
    })
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Notebook reset. Its notes are gone from Memory.',
    )
    expect((await notebook.list({ signal: SIGNAL, scope: PERSONAL })).notes).toEqual([])
    // The frame told the Host through `sdk.memory.notifyChanged`; no polling is involved.
    expect(fixture.events.filter((event) => event.kind === 'notes-changed')).toEqual([
      { kind: 'notes-changed', key: NOTEBOOK_KEY, extensionId: EXTENSION_ID },
    ])

    // The section closes its own handle on unmount; the main module's handle keeps working.
    unmount?.()
    await vi.waitFor(() => expect(fixture.closedHandles).toHaveLength(1))
    await notebook.save({
      signal: SIGNAL,
      scope: PERSONAL,
      note: {
        id: 'after-unmount',
        text: 'Saved after the settings section closed its handle',
        load: 'on-demand',
        createdAt: 1,
        updatedAt: 1,
        generatedBy: 'agent',
      },
    })
    expect(
      (await notebook.list({ signal: SIGNAL, scope: PERSONAL })).notes.map((note) => note.id),
    ).toEqual(['after-unmount'])
  })

  it('refuses notifyChanged for an extension that declares no Memory providers', async () => {
    const fixture = await fixtureModules(notebookPackage(false))
    const frameSdk = fixture.sdkFor(SETTINGS_SECTION_ID)

    const refusal = await frameSdk.memory.notifyChanged('notebook').catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(ExtensionCapabilityError)
    expect(refusal).toMatchObject({ code: 'undeclared-capability' })
    expect(fixture.events).toEqual([])
  })
})
