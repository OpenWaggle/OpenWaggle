import type {
  DiscoveredExtensionPackage,
  ExtensionDiscoveryRoot,
  ExtensionInstalledFrom,
} from '../../extensions/types'
import { failureMessage } from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'
import type {
  ExtensionInstallRecord,
  ExtensionInstallRecords,
} from '../../ports/extension-install-repository'
import {
  EXTENSION_INSTALL_RECORDS_FILE,
  extensionInstallRecordsPath,
  readExtensionInstallRecords,
} from './install-records'

/**
 * A package in the extension folder must be in a directory named after its id. A folder install
 * runs from its own path, whose name may differ, so its id is the one it was installed under
 * (`install-records.ts`).
 */
export interface PackageLocation {
  readonly packagePath: string
  readonly expectedId: string
  readonly linked: boolean
  /** The repository its install record names, for the card's link (issue #671). */
  readonly repository: string | null
  /** Where it was installed from, for the row's source and Update; none when placed by hand. */
  readonly installSource: ExtensionInstalledFrom | null
}

export function locationFields(location: PackageLocation) {
  return {
    ...(location.linked ? { linkedFolder: true as const } : {}),
    ...(location.repository === null ? {} : { repository: location.repository }),
    ...(location.installSource === null ? {} : { installSource: location.installSource }),
  }
}

function installedFrom(record: ExtensionInstallRecord | undefined) {
  if (record === undefined) return null
  const from: ExtensionInstalledFrom = {
    kind: record.kind,
    source: record.source,
    pinned: record.pinned,
  }
  return from
}

function installRecordsFailure(root: ExtensionDiscoveryRoot, error: unknown) {
  const recordsPath = extensionInstallRecordsPath(root.rootPath)
  const result: DiscoveredExtensionPackage = {
    id: EXTENSION_INSTALL_RECORDS_FILE,
    scope: root.scope,
    packagePath: recordsPath,
    manifestPath: recordsPath,
    manifest: null,
    buildPlan: null,
    contentHash: null,
    sdkCompatibility: null,
    diagnostics: [
      {
        severity: 'error',
        code: 'filesystem-error',
        message: `Failed to read the extension install records, so folder installs are not listed: ${failureMessage(error)}`,
        path: recordsPath,
      },
    ],
  }
  return result
}

/** Folder installs, which run from where they are, listed from the root's install records. */
export function linkedPackageLocations(records: ExtensionInstallRecords) {
  const locations: PackageLocation[] = []
  for (const [extensionId, record] of Object.entries(records)) {
    if (record.kind === 'folder' && record.path !== undefined) {
      locations.push({
        packagePath: record.path,
        expectedId: extensionId,
        linked: true,
        repository: record.repository ?? null,
        installSource: installedFrom(record),
      })
    }
  }
  return locations
}

/** The root's install records, or none and a diagnostic package when they cannot be read. */
export async function readRootInstallRecords(root: ExtensionDiscoveryRoot) {
  const noRecords: ExtensionInstallRecords = {}
  return readExtensionInstallRecords(root.rootPath).then(
    (records) => ({ records, failure: null }),
    (error: unknown) => ({ records: noRecords, failure: installRecordsFailure(root, error) }),
  )
}

/** The package directories in the root, each with the repository its install record names. */
export function directoryPackageLocations(
  root: ExtensionDiscoveryRoot,
  packageDirectoryNames: readonly string[],
  records: ExtensionInstallRecords,
) {
  return packageDirectoryNames.map((packageDirectoryName) => {
    const location: PackageLocation = {
      packagePath: platformPath().join(root.rootPath, packageDirectoryName),
      expectedId: packageDirectoryName,
      linked: false,
      repository: records[packageDirectoryName]?.repository ?? null,
      installSource: installedFrom(records[packageDirectoryName]),
    }
    return location
  })
}
