import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import {
  createExtensionBrokerSdkFromInvoke,
  type ExtensionBrokerSdk,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import type { ExtensionBrokerTransport } from '@shared/extension-sdk-core'
import {
  getContentHashRelativePaths,
  getManifestContentHashInput,
  normalizeManifestRelativePath,
} from '../adapters/extensions/content-hash-input'
import { loadExtensionManifest } from '../adapters/extensions/manifest-loader'
import {
  calculateContentHash,
  resolveSafePackageFilePath,
} from '../adapters/extensions/package-files'
import {
  createTrustedMainNetworkPolicy,
  runWithTrustedMainNetworkPolicy,
} from '../adapters/extension-egress/trusted-main-network-egress'
import { env } from '../env'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import type { DiscoveredExtensionPackage, ExtensionPackageScope } from './types'

export const TRUSTED_MAIN_CONTRIBUTION_ID = 'openwaggle.trusted-main'
const TRUSTED_MAIN_CONTENT_HASH_QUERY = 'openwaggleExtensionContentHash'

export class TrustedMainAutomationDisabledError extends Error {
  constructor(extensionId: string) {
    super(`Trusted main extension "${extensionId}" cannot run during non-disruptive automation.`)
    this.name = 'TrustedMainAutomationDisabledError'
  }
}

let trustedMainRuntimeCacheRootPromise: Promise<string> | null = null

export interface TrustedMainExtensionIdentity {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly packagePath: string
  readonly scope: ExtensionPackageScope
  readonly contentHash: string
}

export interface TrustedMainExtensionContext {
  readonly extension: TrustedMainExtensionIdentity
  readonly sdk: ExtensionBrokerSdk
}

export type TrustedMainExtensionCleanup = () => void | Promise<void>
export type TrustedMainExtensionActivateResult = undefined | TrustedMainExtensionCleanup

export interface TrustedMainExtensionModule {
  readonly activate: (
    context: TrustedMainExtensionContext,
  ) => TrustedMainExtensionActivateResult | Promise<TrustedMainExtensionActivateResult>
}

export interface LoadedTrustedMainExtensionModule {
  readonly module: TrustedMainExtensionModule
  readonly entryPath: string
}

export type TrustedMainExtensionModuleLoader = (
  extensionPackage: DiscoveredExtensionPackage,
  contentHash: string,
) => Promise<LoadedTrustedMainExtensionModule>

function activateExport(value: object) {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'activate')
  if (!descriptor) {
    return undefined
  }
  if ('value' in descriptor) {
    const result: unknown = descriptor.value
    return result
  }
  const result: unknown = descriptor.get?.call(value)
  return result
}

function defaultExport(value: object) {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'default')
  if (!descriptor) {
    return undefined
  }
  if ('value' in descriptor) {
    const result: unknown = descriptor.value
    return result
  }
  const result: unknown = descriptor.get?.call(value)
  return result
}

export function hasTrustedMainRuntime(extensionPackage: DiscoveredExtensionPackage) {
  return extensionPackage.manifest?.trusted?.main !== undefined
}

function isDirectTrustedMainExtensionModule(value: unknown): value is TrustedMainExtensionModule {
  return typeof value === 'object' && value !== null && typeof activateExport(value) === 'function'
}

export function trustedMainExtensionModule(value: unknown) {
  if (isDirectTrustedMainExtensionModule(value)) {
    return value
  }
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const defaultValue = defaultExport(value)
  return isDirectTrustedMainExtensionModule(defaultValue) ? defaultValue : null
}

function trustedMainModuleImport(moduleUrl: string) {
  return import(/* @vite-ignore */ moduleUrl).then((moduleNamespace: unknown) => moduleNamespace)
}

function trustedMainModuleUrl(filePath: string, contentHash: string) {
  // `toFileUrl` is synchronous under its Effect (Node's `pathToFileURL`); a failure throws, as it did.
  const url = Effect.runSync(platformPath().toFileUrl(filePath))
  url.searchParams.set(TRUSTED_MAIN_CONTENT_HASH_QUERY, contentHash)
  return url.toString()
}

function exportSummary(value: unknown) {
  if (typeof value !== 'object' || value === null) {
    return typeof value
  }
  return Object.keys(value).sort().join(',') || '<none>'
}

function trustedMainEntry(extensionPackage: DiscoveredExtensionPackage) {
  return extensionPackage.manifest?.trusted?.main ?? null
}

function trustedMainRuntimeCacheRoot() {
  trustedMainRuntimeCacheRootPromise ??= runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.makeTempDirectory({ prefix: 'openwaggle-trusted-main-' })),
  )
  return trustedMainRuntimeCacheRootPromise
}

/** Copies one hash-covered file into the staged package, creating its folder. */
function stageTrustedMainFile(sourcePath: string, stagedPath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(stagedPath), { recursive: true })
      yield* fs.copyFile(sourcePath, stagedPath)
    }),
  )
}

async function stageTrustedMainRuntimeFiles(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
}) {
  const manifest = input.extensionPackage.manifest
  const relativeEntryPath = trustedMainEntry(input.extensionPackage)
  if (!manifest || !relativeEntryPath) {
    return null
  }

  const path = platformPath()
  const packageCachePath = path.join(
    await trustedMainRuntimeCacheRoot(),
    input.extensionPackage.id,
    input.contentHash,
  )
  for (const relativePath of getContentHashRelativePaths(getManifestContentHashInput(manifest))) {
    const normalizedRelativePath = normalizeManifestRelativePath(relativePath)
    const sourcePath = await resolveSafePackageFilePath(
      input.extensionPackage.packagePath,
      normalizedRelativePath,
    )
    if (!sourcePath) {
      return null
    }

    await stageTrustedMainFile(sourcePath, path.join(packageCachePath, normalizedRelativePath))
  }

  return path.join(packageCachePath, normalizeManifestRelativePath(relativeEntryPath))
}

function assertTrustedMainEntryIsHashCovered(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly relativePath: string
}) {
  const manifest = input.extensionPackage.manifest
  if (!manifest) {
    return false
  }

  const normalizedRelativePath = normalizeManifestRelativePath(input.relativePath)
  return getContentHashRelativePaths(getManifestContentHashInput(manifest)).includes(
    normalizedRelativePath,
  )
}

export async function resolveTrustedMainEntryFilePath(
  extensionPackage: DiscoveredExtensionPackage,
  contentHash: string,
) {
  const relativePath = trustedMainEntry(extensionPackage)
  if (!relativePath) {
    return null
  }
  if (!assertTrustedMainEntryIsHashCovered({ extensionPackage, relativePath })) {
    return null
  }

  const manifestResult = await loadExtensionManifest(extensionPackage.manifestPath)
  if (
    !manifestResult.manifest ||
    !manifestResult.rawManifest ||
    manifestResult.manifest.id !== extensionPackage.id ||
    // A folder install runs from a folder named as its author likes (issue #671).
    (extensionPackage.linkedFolder !== true &&
      manifestResult.manifest.id !== platformPath().basename(extensionPackage.packagePath))
  ) {
    return null
  }

  const contentHashResult = await calculateContentHash(
    extensionPackage.packagePath,
    manifestResult.rawManifest,
    getManifestContentHashInput(manifestResult.manifest),
  )
  if (contentHashResult.contentHash !== contentHash) {
    return null
  }

  return resolveSafePackageFilePath(
    extensionPackage.packagePath,
    normalizeManifestRelativePath(relativePath),
  )
}

export async function importTrustedMainExtensionModule(
  extensionPackage: DiscoveredExtensionPackage,
  contentHash: string,
) {
  const entryPath = await resolveTrustedMainEntryFilePath(extensionPackage, contentHash)
  if (!entryPath) {
    throw new Error(`Trusted main runtime entry for "${extensionPackage.id}" is unavailable.`)
  }

  const stagedEntryPath = await stageTrustedMainRuntimeFiles({ extensionPackage, contentHash })
  if (!stagedEntryPath) {
    throw new Error(`Trusted main runtime entry for "${extensionPackage.id}" is unavailable.`)
  }

  const moduleNamespace = await trustedMainModuleImport(
    trustedMainModuleUrl(stagedEntryPath, contentHash),
  )
  const module = trustedMainExtensionModule(moduleNamespace)
  if (!module) {
    throw new Error(
      `Trusted main extension module must export an activate(context) function. Received exports: ${exportSummary(moduleNamespace)}.`,
    )
  }

  return { module, entryPath }
}

export function createTrustedMainExtensionContext(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
  readonly transport: ExtensionBrokerTransport
}) {
  const manifest = input.extensionPackage.manifest
  const invoke: ExtensionSdkInvoke = (request) =>
    input.transport({
      extensionId: input.extensionPackage.id,
      contributionId: TRUSTED_MAIN_CONTRIBUTION_ID,
      capability: request.capability,
      method: request.method,
      scope: request.scope,
      ...(request.payload !== undefined ? { payload: request.payload } : {}),
    })

  return {
    extension: {
      id: input.extensionPackage.id,
      name: manifest?.name ?? input.extensionPackage.id,
      version: manifest?.version ?? '',
      packagePath: input.extensionPackage.packagePath,
      scope: input.extensionPackage.scope,
      contentHash: input.contentHash,
    },
    sdk: createExtensionBrokerSdkFromInvoke(invoke),
  } satisfies TrustedMainExtensionContext
}

export async function activateTrustedMainExtension(input: {
  readonly extensionPackage: DiscoveredExtensionPackage
  readonly contentHash: string
  readonly transport: ExtensionBrokerTransport
  readonly loadModule?: TrustedMainExtensionModuleLoader
}) {
  if (env.OPENWAGGLE_AUTOMATION === '1') {
    throw new TrustedMainAutomationDisabledError(input.extensionPackage.id)
  }
  const loader = input.loadModule ?? importTrustedMainExtensionModule
  const networkPolicy = createTrustedMainNetworkPolicy(input.extensionPackage)
  const loaded = await runWithTrustedMainNetworkPolicy(networkPolicy, () =>
    loader(input.extensionPackage, input.contentHash),
  )
  const cleanup = await runWithTrustedMainNetworkPolicy(networkPolicy, () => {
    const context = createTrustedMainExtensionContext({
      extensionPackage: input.extensionPackage,
      contentHash: input.contentHash,
      transport: input.transport,
    })
    return loaded.module.activate(context)
  })
  if (cleanup !== undefined && typeof cleanup !== 'function') {
    throw new Error(
      'Trusted main extension activate(context) must return a cleanup function or void.',
    )
  }

  return {
    entryPath: loaded.entryPath,
    cleanup:
      cleanup === undefined
        ? null
        : () => runWithTrustedMainNetworkPolicy(networkPolicy, () => cleanup()),
  }
}
