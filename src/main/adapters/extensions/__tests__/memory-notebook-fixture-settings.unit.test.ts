// @vitest-environment jsdom

import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  ExtensionMainRuntimeContext,
  MemoryProviderDefinition,
  OpenWaggleExtensionMountContext,
} from '@openwaggle/extension-sdk'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  createExtensionBrokerSdkFromInvoke,
  createOpenWaggleExtensionTheme,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { extensionQaFixtureSourcePath } from '../../../../../scripts/extension-qa-fixtures'
import { routeSqliteCapability } from '../../../application/extension-capability-broker-sqlite'
import { runPlatformEffect } from '../../../platform/platform-services'
import { ExtensionSqliteHost } from '../../../ports/extension-sqlite-host'
import { AppLogger, type AppLoggerService } from '../../../services/logger-service'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeBetterSqliteExtensionSqliteHost } from '../better-sqlite-extension-sqlite-host'

const EXTENSION_ID = 'openwaggle-memory-notebook'
const SETTINGS_SECTION_ID = 'notebook.settings'
const PERSONAL = { kind: 'personal' } as const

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

/** The fixture's modules, and `sdk.sqlite` over the Host's SQLite route for the package. */
async function fixtureModules() {
  const directory = await temporaryTestDirectory('memory-notebook-settings-')
  const fileSystem = await runPlatformEffect(FileSystem.FileSystem.use((fs) => Effect.succeed(fs)))
  const sqlite = makeBetterSqliteExtensionSqliteHost({
    root: path.join(directory, 'extension-data'),
    fileSystem,
  })
  cleanups.push(() => Effect.runPromise(sqlite.closeAll))
  const sdkFor = (contributionId: string) => {
    const invoke: ExtensionSdkInvoke = (request) =>
      Effect.runPromise(
        routeSqliteCapability({
          invocation: {
            extensionId: EXTENSION_ID,
            contributionId,
            capability: request.capability,
            method: request.method,
            scope: request.scope,
            ...(request.payload === undefined ? {} : { payload: request.payload }),
          },
          packageScope: { kind: 'global' },
          timestamp: Date.now(),
        }).pipe(
          Effect.provideService(ExtensionSqliteHost, sqlite.host),
          Effect.provideService(AppLogger, SILENT_LOGGER),
        ),
      )
    return createExtensionBrokerSdkFromInvoke(invoke)
  }
  // The sources, as the github-issues fixture's tests load them; the bundles are loaded by path in
  // memory-notebook-fixture.integration.test.ts, which the trusted main loader imports.
  const load = (source: string) =>
    import(pathToFileURL(path.join(extensionQaFixtureSourcePath(EXTENSION_ID), source)).href)
  return { sdkFor, load }
}

describe('Memory Notebook settings section', () => {
  it('shows the note count, and Reset notebook empties the notebook and OpenWaggle hears of it', async () => {
    const fixture = await fixtureModules()
    const providers = new Map<string, MemoryProviderDefinition>()
    const notifyChanged = vi.fn<(providerId?: string) => void>()
    const activate = exported(await fixture.load('main/activate.ts'), 'activate', isActivate)
    const mainSdk = { ...fixture.sdkFor('openwaggle.trusted-main') }
    // No embedding model here: the notebook searches lexically.
    Reflect.deleteProperty(mainSdk, 'embeddings')
    const stop = await activate(
      fromPartial({
        sdk: {
          ...mainSdk,
          memory: {
            registerProvider: (definition: MemoryProviderDefinition) => {
              providers.set(definition.id, definition)
              return () => providers.delete(definition.id)
            },
            notifyChanged,
          },
        },
      }),
    )
    if (stop !== undefined) cleanups.push(stop)
    const notebook = providers.get('notebook')
    if (notebook === undefined || notebook.readOnly === true) {
      throw new Error('The fixture must register a read-write notebook.')
    }
    for (const id of ['a', 'b']) {
      await notebook.save({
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
    expect((await notebook.list({ scope: PERSONAL })).notes).toEqual([])
    await vi.waitFor(() => expect(notifyChanged).toHaveBeenCalledWith('notebook'), {
      timeout: 5000,
    })
  })
})
