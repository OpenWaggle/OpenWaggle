import * as FileSystem from 'effect/FileSystem'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { checkExtensionSdkCompatibility } from '../../extensions/sdk-compatibility'
import type {
  DiscoveredExtensionPackage,
  ExtensionDiagnostic,
  ExtensionDiscoveryOptions,
  ExtensionDiscoveryRoot,
  ExtensionPackageScope,
  ExtensionSdkCompatibility,
} from '../../extensions/types'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { getExtensionBuildPlan } from './build-plan'
import { getManifestContentHashInput } from './content-hash-input'
import { getProjectExtensionRoot } from './extension-paths'
import {
  directoryPackageLocations,
  linkedPackageLocations,
  locationFields,
  type PackageLocation,
  readRootInstallRecords,
} from './discovery-locations'
import { loadExtensionManifest } from './manifest-loader'
import { calculateContentHash, validateDeclaredFiles } from './package-files'
import { diagnoseRuntimeRequirements } from './runtime-requirements'
import { failureMessage, isPlatformFailure } from '../../platform/platform-file-errors'

function scopeSortKey(scope: ExtensionPackageScope) {
  return scope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    : OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND
}

function compareDiscoveredPackages(
  left: DiscoveredExtensionPackage,
  right: DiscoveredExtensionPackage,
) {
  const scopeComparison = scopeSortKey(left.scope).localeCompare(scopeSortKey(right.scope))
  return scopeComparison !== 0 ? scopeComparison : left.id.localeCompare(right.id)
}

function getDiscoveryRoots(options: ExtensionDiscoveryOptions) {
  const roots: ExtensionDiscoveryRoot[] = []
  if (options.globalRootPath) {
    roots.push({
      scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
      rootPath: options.globalRootPath,
    })
  }
  if (options.projectPath) {
    roots.push({
      scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath: options.projectPath },
      rootPath: getProjectExtensionRoot(options.projectPath),
    })
  }
  return roots
}

async function listPackageDirectories(rootPath: string) {
  try {
    const entries = await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.readDirectoryEntries(rootPath)),
    )
    const directoryNames: string[] = []
    for (const entry of entries) {
      if (entry.type === 'Directory') {
        directoryNames.push(entry.name)
      }
    }
    return directoryNames.sort((left, right) => left.localeCompare(right))
  } catch (error) {
    if (isPlatformFailure(error, 'NotFound')) {
      return []
    }
    throw error
  }
}

function getManifestPath(packagePath: string) {
  return platformPath().join(packagePath, OPENWAGGLE_EXTENSION.MANIFEST_FILE)
}

function getSdkCompatibility(requiredRange: string, hostSdkVersion: string) {
  return checkExtensionSdkCompatibility(requiredRange, hostSdkVersion)
}

function sdkDiagnostics(compatibility: ExtensionSdkCompatibility) {
  if (compatibility.compatible) {
    return [] satisfies readonly ExtensionDiagnostic[]
  }
  return [
    {
      severity: 'error',
      code: compatibility.reason?.includes('not supported')
        ? 'sdk-range-invalid'
        : 'sdk-incompatible',
      message: compatibility.reason ?? 'Extension SDK range is not compatible with this host.',
    },
  ] satisfies readonly ExtensionDiagnostic[]
}

function runtimeRequirementDiagnosticPaths(diagnostics: readonly ExtensionDiagnostic[]) {
  const paths = new Set<string>()
  for (const diagnostic of diagnostics) {
    if (
      diagnostic.code === OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_REQUIREMENT_MISSING &&
      diagnostic.path !== undefined
    ) {
      paths.add(diagnostic.path)
    }
  }
  return paths
}

function contentHashDiagnosticsForView(input: {
  readonly contentHashDiagnostics: readonly ExtensionDiagnostic[]
  readonly runtimeRequirementDiagnostics: readonly ExtensionDiagnostic[]
}) {
  const runtimeRequirementPaths = runtimeRequirementDiagnosticPaths(
    input.runtimeRequirementDiagnostics,
  )

  return input.contentHashDiagnostics.filter(
    (diagnostic) =>
      diagnostic.code !== OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_FILE_MISSING ||
      diagnostic.path === undefined ||
      !runtimeRequirementPaths.has(diagnostic.path),
  )
}

async function discoverPackage(
  root: ExtensionDiscoveryRoot,
  location: PackageLocation,
  hostSdkVersion: string,
) {
  const { packagePath, expectedId } = location
  const manifestPath = getManifestPath(packagePath)
  const manifestResult = await loadExtensionManifest(manifestPath)
  const baseDiagnostics: ExtensionDiagnostic[] = [...manifestResult.diagnostics]

  if (!manifestResult.manifest || !manifestResult.rawManifest) {
    const result: DiscoveredExtensionPackage = {
      id: expectedId,
      scope: root.scope,
      packagePath,
      manifestPath,
      manifest: null,
      buildPlan: null,
      contentHash: null,
      sdkCompatibility: null,
      diagnostics: baseDiagnostics,
      ...locationFields(location),
    }
    return result
  }

  const { manifest, rawManifest } = manifestResult

  if (manifest.id !== expectedId) {
    baseDiagnostics.push({
      severity: 'error',
      code: 'manifest-id-mismatch',
      message: location.linked
        ? `Manifest id "${manifest.id}" must match the id "${expectedId}" this folder was installed as. Install the folder again.`
        : `Manifest id "${manifest.id}" must match extension directory "${expectedId}".`,
      path: manifestPath,
    })
  }

  const [
    sourceDiagnostics,
    artifactDiagnostics,
    contentHash,
    buildPlan,
    runtimeRequirementDiagnostics,
  ] = await Promise.all([
    validateDeclaredFiles({
      packagePath,
      relativePaths: manifest.sourceFiles,
      label: OPENWAGGLE_EXTENSION.LABELS.SOURCE_FILE,
      missingCode: 'source-file-missing',
    }),
    validateDeclaredFiles({
      packagePath,
      relativePaths: manifest.builtArtifacts,
      label: OPENWAGGLE_EXTENSION.LABELS.BUILT_ARTIFACT,
      missingCode: 'built-artifact-missing',
    }),
    calculateContentHash(packagePath, rawManifest, getManifestContentHashInput(manifest)),
    getExtensionBuildPlan(packagePath, rawManifest, manifest),
    diagnoseRuntimeRequirements({ packagePath, manifest }),
  ])
  const sdkCompatibility = getSdkCompatibility(manifest.sdk.openwaggle, hostSdkVersion)
  const contentHashDiagnostics = contentHashDiagnosticsForView({
    contentHashDiagnostics: contentHash.diagnostics,
    runtimeRequirementDiagnostics,
  })

  const result: DiscoveredExtensionPackage = {
    id: manifest.id,
    scope: root.scope,
    packagePath,
    manifestPath,
    manifest,
    buildPlan: buildPlan.buildPlan,
    contentHash: contentHash.contentHash,
    sdkCompatibility,
    diagnostics: [
      ...baseDiagnostics,
      ...sourceDiagnostics,
      ...artifactDiagnostics,
      ...contentHashDiagnostics,
      ...buildPlan.diagnostics,
      ...runtimeRequirementDiagnostics,
      ...sdkDiagnostics(sdkCompatibility),
    ],
    ...locationFields(location),
  }
  return result
}

async function discoverRoot(root: ExtensionDiscoveryRoot, hostSdkVersion: string) {
  try {
    const packageDirectoryNames = await listPackageDirectories(root.rootPath)
    const installed = await readRootInstallRecords(root)
    const directoryLocations = directoryPackageLocations(
      root,
      packageDirectoryNames,
      installed.records,
    )
    const packages = await Promise.all(
      [...directoryLocations, ...linkedPackageLocations(installed.records)].map((location) =>
        discoverPackage(root, location, hostSdkVersion),
      ),
    )
    return installed.failure === null ? packages : [...packages, installed.failure]
  } catch (error) {
    const result: readonly DiscoveredExtensionPackage[] = [
      {
        id: platformPath().basename(root.rootPath),
        scope: root.scope,
        packagePath: root.rootPath,
        manifestPath: getManifestPath(root.rootPath),
        manifest: null,
        buildPlan: null,
        contentHash: null,
        sdkCompatibility: null,
        diagnostics: [
          {
            severity: 'error',
            code: 'filesystem-error',
            message: `Failed to discover extension root: ${failureMessage(error)}`,
            path: root.rootPath,
          },
        ],
      },
    ]
    return result
  }
}

export async function discoverExtensionPackages(options: ExtensionDiscoveryOptions) {
  const hostSdkVersion = options.hostSdkVersion || OPENWAGGLE_EXTENSION.SDK_VERSION
  const nestedResults = await Promise.all(
    getDiscoveryRoots(options).map((root) => discoverRoot(root, hostSdkVersion)),
  )
  return nestedResults.flat().sort(compareDiscoveredPackages)
}
