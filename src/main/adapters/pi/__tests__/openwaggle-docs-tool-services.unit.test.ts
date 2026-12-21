import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocsBundleError } from '../../../errors'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../../../extensions/types'
import type { DocsBundleServiceShape } from '../../../ports/docs-bundle-service'
import type { OpenWagglePiExtensionSelectionServices } from '../openwaggle-pi-extension-selection'

const warnings = vi.hoisted<{ calls: string[] }>(() => ({ calls: [] }))

vi.mock('../../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../logger')>()
  return {
    ...original,
    createLogger: (namespace: string) => ({
      ...original.createLogger(namespace),
      warn: (message: string) => {
        warnings.calls.push(message)
      },
    }),
  }
})

const { createOpenWaggleDocsToolServices } = await import('../openwaggle-docs-tool-services')

const BUNDLE_PATH = '/resources/openwaggle-docs'
const PROJECT_PATH = '/repo'
const PACKAGE_HASH = 'package-hash'
const NOW = 1_798_761_600_000
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function extensionPackage() {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'ow-docs-services-'))
  tempDirs.push(tempDir)
  const packagePath = path.join(tempDir, 'deploy')
  await mkdir(path.join(packagePath, 'docs'), { recursive: true })
  await writeFile(path.join(packagePath, 'docs', 'usage.md'), '# Deploy\n')
  const result: DiscoveredExtensionPackage = {
    id: 'acme.deploy',
    scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
    packagePath,
    manifestPath: path.join(packagePath, OPENWAGGLE_EXTENSION.MANIFEST_FILE),
    manifest: {
      manifestVersion: 1,
      id: 'acme.deploy',
      name: 'Acme Deploy',
      version: '1.0.0',
      sdk: { openwaggle: OPENWAGGLE_EXTENSION.SDK_VERSION },
      sourceFiles: [],
      builtArtifacts: [],
      docs: { topics: [{ id: 'usage', title: 'Deploy usage', path: 'docs/usage.md' }] },
    },
    buildPlan: null,
    contentHash: PACKAGE_HASH,
    sdkCompatibility: {
      hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
      requiredRange: OPENWAGGLE_EXTENSION.SDK_VERSION,
      compatible: true,
    },
    diagnostics: [],
  }
  return result
}

function enabledLifecycle(extension: DiscoveredExtensionPackage) {
  const state: ExtensionLifecycleState = {
    extensionId: extension.id,
    scope: extension.scope,
    enabled: true,
    builtInputHash: null,
    buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
    buildLog: null,
    loadFailedContentHash: null,
    diagnostics: [],
    installedAt: NOW,
    updatedAt: NOW,
  }
  return state
}

function services(
  docsBundle: Partial<DocsBundleServiceShape>,
  extensionSelection: Partial<OpenWagglePiExtensionSelectionServices> = {},
) {
  return createOpenWaggleDocsToolServices({
    docsBundle: fromPartial<DocsBundleServiceShape>({
      getBundlePath: () => Effect.succeed(BUNDLE_PATH),
      loadBundle: () => Effect.succeed({ bundlePath: BUNDLE_PATH, generatedAt: 'now', topics: [] }),
      ...docsBundle,
    }),
    extensionSelection: fromPartial<OpenWagglePiExtensionSelectionServices>({
      manager: fromPartial({ listPackages: () => Effect.succeed([]) }),
      ...extensionSelection,
    }),
  })
}

interface ExtensionCase {
  readonly disabledForProject?: boolean
  readonly lifecycle?: (extension: DiscoveredExtensionPackage) => ExtensionLifecycleState | null
  readonly extension?: (extension: DiscoveredExtensionPackage) => DiscoveredExtensionPackage
}

async function extensionServices(input: ExtensionCase = {}) {
  const found = await extensionPackage()
  const extension = input.extension?.(found) ?? found
  const lifecycle = input.lifecycle ? input.lifecycle(extension) : enabledLifecycle(extension)
  return services(
    {},
    {
      manager: fromPartial({ listPackages: () => Effect.succeed([extension]) }),
      lifecycleRepository: fromPartial({ get: () => Effect.succeed(lifecycle) }),
      projectOverridesRepository: fromPartial({
        get: () =>
          Effect.succeed(
            input.disabledForProject === true ? fromPartial({ disabled: true }) : null,
          ),
      }),
    },
  )
}

const BUILD_INPUT_HASH = 'build-input-hash'

/** States in which the runtime does not load the extension, so its docs stay out. */
const NOT_RUNNING: readonly (readonly [string, ExtensionCase])[] = [
  ['turned off for the project', { disabledForProject: true }],
  [
    'turned off',
    { lifecycle: (extension) => ({ ...enabledLifecycle(extension), enabled: false }) },
  ],
  [
    'SDK-incompatible',
    {
      extension: (extension) => ({
        ...extension,
        sdkCompatibility: {
          hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
          requiredRange: '>=99.0.0',
          compatible: false,
        },
      }),
    },
  ],
  [
    'invalid',
    {
      extension: (extension) => ({
        ...extension,
        diagnostics: [
          {
            severity: OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITY.ERROR,
            code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_ARTIFACTS_INVALID,
            message: 'dist/index.js is missing.',
          },
        ],
      }),
    },
  ],
  [
    'failed to build',
    {
      extension: (extension) => ({
        ...extension,
        buildPlan: {
          installSource: OPENWAGGLE_EXTENSION.INSTALL_SOURCE.LOCAL_BUILD,
          command: 'bun run build',
          outputPaths: ['dist/index.js'],
          buildRequired: true,
          inputHash: BUILD_INPUT_HASH,
        },
      }),
      lifecycle: (extension) => ({
        ...enabledLifecycle(extension),
        builtInputHash: BUILD_INPUT_HASH,
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
      }),
    },
  ],
  [
    'failed to load these files',
    {
      lifecycle: (extension) => ({
        ...enabledLifecycle(extension),
        loadFailedContentHash: PACKAGE_HASH,
      }),
    },
  ],
]

describe('createOpenWaggleDocsToolServices', () => {
  it('names the bundle root only when the bundle loads', async () => {
    expect(await Effect.runPromise(services({}).availableBundlePath())).toBe(BUNDLE_PATH)
  })

  it('offers docs of an extension the Run loads', async () => {
    const view = await Effect.runPromise(
      (await extensionServices()).discover({ projectPaths: [PROJECT_PATH] }),
    )
    expect(view.extensionTopics.map((topic) => topic.topic)).toEqual([
      'extension:acme.deploy/usage',
    ])
  })

  it.each(NOT_RUNNING)('leaves out docs of an extension %s', async (_state, extensionCase) => {
    const view = await Effect.runPromise(
      (await extensionServices(extensionCase)).discover({ projectPaths: [PROJECT_PATH] }),
    )
    expect(view.extensionTopics).toEqual([])
  })

  it('turns a missing bundle into null and reports it once per process', async () => {
    const missing = services({
      loadBundle: () =>
        Effect.fail(new DocsBundleError({ operation: 'load-installed-docs', cause: 'ENOENT' })),
    })
    expect(await Effect.runPromise(missing.availableBundlePath())).toBeNull()
    expect(await Effect.runPromise(missing.availableBundlePath())).toBeNull()
    expect(warnings.calls).toEqual([
      'The installed OpenWaggle docs bundle is unavailable for agent Runs',
    ])
  })
})
