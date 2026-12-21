import fs from 'node:fs/promises'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import JSZip from 'jszip'
import { discoverExtensionPackages } from '../../adapters/extensions/discovery'
import { makeFilesystemExtensionInstallRepository } from '../../adapters/filesystem-extension-install-repository'
import type { ExtensionLifecycleState, ExtensionPackageScope } from '../../extensions/types'
import { ExtensionInstallRepository } from '../../ports/extension-install-repository'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import {
  ExtensionManagerService,
  type ExtensionManagerServiceShape,
  ExtensionPackageDiscovery,
} from '../../ports/extension-manager-service'
import {
  ExtensionPackageFetcher,
  type ExtensionPackageFetcherShape,
} from '../../ports/extension-package-fetcher'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { TrustedMainActivationDependenciesTestLayer } from './extension-trusted-main-activation-test-layer'

export const GLOBAL_SCOPE: ExtensionPackageScope = { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND }

export function manifestFor(input: { readonly id: string; readonly version?: string }) {
  return `${JSON.stringify({
    manifestVersion: 1,
    id: input.id,
    name: `Extension ${input.id}`,
    version: input.version ?? '1.0.0',
    sdk: { openwaggle: '>=0.1.0 <0.2.0' },
    sourceFiles: ['src/index.ts'],
    builtArtifacts: ['dist/index.js'],
  })}\n`
}

/**
 * The files of a valid extension package, relative to its root; with `repository`, a package.json
 * that names it.
 */
export function packageFiles(input: {
  readonly id: string
  readonly version?: string
  readonly repository?: unknown
}) {
  const files: Record<string, string> = {
    [OPENWAGGLE_EXTENSION.MANIFEST_FILE]: manifestFor(input),
    'src/index.ts': 'export const source = true\n',
    'dist/index.js': `export const version = ${JSON.stringify(input.version ?? '1.0.0')}\n`,
  }
  if (input.repository !== undefined) {
    files['package.json'] = `${JSON.stringify({ name: input.id, repository: input.repository })}\n`
  }
  return files
}

export async function writeFiles(directory: string, files: Readonly<Record<string, string>>) {
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(directory, relativePath)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, content)
  }
}

export async function writeZip(input: {
  readonly zipPath: string
  readonly files: Readonly<Record<string, string>>
  readonly prefix?: string
}) {
  const zip = new JSZip()
  for (const [relativePath, content] of Object.entries(input.files)) {
    zip.file(`${input.prefix ?? ''}${relativePath}`, content)
  }
  await fs.writeFile(
    input.zipPath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }),
  )
}

export async function pathExists(filePath: string) {
  return fs.stat(filePath).then(
    () => true,
    () => false,
  )
}

function scopeKey(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? 'global'
    : `project:${scope.projectPath}`
}

/** Lifecycle records in memory, keyed by extension id and scope. */
export function memoryLifecycleRepository() {
  const states = new Map<string, ExtensionLifecycleState>()
  const key = (extensionId: string, scope: ExtensionPackageScope) =>
    `${extensionId}|${scopeKey(scope)}`
  const repository = ExtensionLifecycleRepository.of({
    get: (lifecycleKey) =>
      Effect.sync(() => states.get(key(lifecycleKey.extensionId, lifecycleKey.scope)) ?? null),
    list: (scope) =>
      Effect.sync(() =>
        [...states.values()].filter((state) => scopeKey(state.scope) === scopeKey(scope)),
      ),
    upsert: (state) =>
      Effect.sync(() => {
        states.set(key(state.extensionId, state.scope), state)
      }),
    delete: (lifecycleKey) =>
      Effect.sync(() => {
        states.delete(key(lifecycleKey.extensionId, lifecycleKey.scope))
      }),
  })
  const disable = (extensionId: string, scope: ExtensionPackageScope) =>
    states.set(
      key(extensionId, scope),
      fromPartial<ExtensionLifecycleState>({ extensionId, scope, enabled: false }),
    )
  return { repository, states, key, disable }
}

export const UNUSED_FETCHER = ExtensionPackageFetcher.of({
  fetch: () => Effect.fail(new Error('No fetch was expected.')),
})

/** Discovery of the files under `globalRootPath` and the listed project, with no build. */
export function filesystemDiscovery(globalRootPath: string) {
  return ExtensionManagerService.of({
    listPackages: (listInput) =>
      Effect.promise(() =>
        discoverExtensionPackages({
          projectPath: listInput.projectPath ?? null,
          globalRootPath,
          hostSdkVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
        }),
      ),
  })
}

export function installTestLayer(input: {
  readonly globalRootPath: string
  readonly lifecycle: ReturnType<typeof memoryLifecycleRepository>
  readonly fetcher?: ExtensionPackageFetcherShape
  /** The auto-building discovery; the plain filesystem discovery when left out. */
  readonly manager?: ExtensionManagerServiceShape
}) {
  const discovery = filesystemDiscovery(input.globalRootPath)
  return Layer.mergeAll(
    Layer.succeed(
      ExtensionInstallRepository,
      makeFilesystemExtensionInstallRepository(input.globalRootPath),
    ),
    Layer.succeed(ExtensionManagerService, input.manager ?? discovery),
    Layer.succeed(ExtensionPackageDiscovery, discovery),
    Layer.succeed(ExtensionLifecycleRepository, input.lifecycle.repository),
    Layer.succeed(ExtensionPackageFetcher, input.fetcher ?? UNUSED_FETCHER),
    Layer.succeed(ExtensionProjectOverridesRepository, {
      get: () => Effect.succeed(null),
      upsert: () => Effect.void,
    }),
    TrustedMainActivationDependenciesTestLayer,
  )
}

export type InstallTestLayer = ReturnType<typeof installTestLayer>

/** A temporary directory with the global extension root inside it and an in-memory lifecycle. */
export async function setupInstallTest(prefix = 'ow-extension-install-') {
  const directory = await temporaryTestDirectory(prefix)
  const globalRootPath = path.join(directory, 'user-data', 'extensions')
  const lifecycle = memoryLifecycleRepository()
  return { directory, globalRootPath, lifecycle }
}

export type InstallTestSetup = Awaited<ReturnType<typeof setupInstallTest>>

/** Runs an install operation against the setup's filesystem, with a fetcher when it needs one. */
export function runInstall<A>(
  context: InstallTestSetup,
  effect: Effect.Effect<A, Error, Layer.Success<InstallTestLayer>>,
  fetcher?: Parameters<typeof installTestLayer>[0]['fetcher'],
) {
  return Effect.runPromise(
    Effect.provide(
      effect,
      installTestLayer({
        globalRootPath: context.globalRootPath,
        lifecycle: context.lifecycle,
        ...(fetcher === undefined ? {} : { fetcher }),
      }),
    ),
  )
}

/** The message of the error the operation fails with. */
export function failure(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error('Expected the operation to fail.')
    },
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
}

/** The parsed `.installs.json` of an extension root. */
export async function readRecords(rootPath: string) {
  const text = await fs.readFile(path.join(rootPath, '.installs.json'), 'utf8')
  const parsed: unknown = JSON.parse(text)
  return parsed
}
