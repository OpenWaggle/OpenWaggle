import * as FileSystem from 'effect/FileSystem'
import { runPlatformEffect } from '../../platform/platform-services'
import { isPlatformFailure } from '../../platform/platform-file-errors'
import { readExtensionInstallRecords, removeExtensionInstallRecord } from './install-records'

async function removePackageDirectory(packagePath: string) {
  try {
    await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.remove(packagePath, { recursive: true })),
    )
    return true
  } catch (error) {
    if (isPlatformFailure(error, 'NotFound')) return false
    throw error
  }
}

export type InstalledExtensionRemoval = 'deleted' | 'unlinked' | 'missing'

/**
 * Removes the extension `extensionId` from the extension folder `rootPath` and its install record.
 * A folder install only loses its record: its folder belongs to the person and stays.
 */
export async function removeInstalledExtensionPackage(input: {
  readonly rootPath: string
  readonly packagePath: string
  readonly extensionId: string
}) {
  const records = await readExtensionInstallRecords(input.rootPath)
  const record = records[input.extensionId]
  if (record?.kind === 'folder') {
    await removeExtensionInstallRecord({ rootPath: input.rootPath, extensionId: input.extensionId })
    const removal: InstalledExtensionRemoval = 'unlinked'
    return { removal, packagePath: record.path ?? record.source }
  }
  const deleted = await removePackageDirectory(input.packagePath)
  const recorded =
    record !== undefined &&
    (await removeExtensionInstallRecord({
      rootPath: input.rootPath,
      extensionId: input.extensionId,
    })) !== null
  const removal: InstalledExtensionRemoval = deleted || recorded ? 'deleted' : 'missing'
  return { removal, packagePath: input.packagePath }
}
