import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { ExtensionSqliteOwner } from '../../ports/extension-sqlite-host'
import { platformPath } from '../../platform/platform-services'
import { sha256 } from '../platform/hashing'

export const EXTENSION_SQLITE_DIRECTORY = 'extension-data'
export const EXTENSION_SQLITE_FILE_SUFFIX = '.sqlite'
const PROJECT_FOLDER_HASH_LENGTH = 16

function folderName(extensionId: string) {
  if (!OPENWAGGLE_EXTENSION.PATTERNS.ID.test(extensionId)) {
    throw new Error(`"${extensionId}" is not a valid extension id.`)
  }
  return extensionId.replaceAll(/[^a-z0-9._-]/gu, '_')
}

/**
 * The folder of a package's databases under `root` (userData/extension-data): the extension id
 * for a global package, and a folder of the project's hash inside it for a project package, so
 * the two never share a file. Ids are validated, so no part can climb out of `root`.
 */
export function extensionSqliteFolder(root: string, owner: ExtensionSqliteOwner) {
  const path = platformPath()
  const base = path.join(root, folderName(owner.extensionId))
  if (owner.packageScope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) return base
  const project = sha256(owner.packageScope.projectPath, 'hex').slice(0, PROJECT_FOLDER_HASH_LENGTH)
  return path.join(base, `project-${project}`)
}

/** Lowercased, so `Notes` and `notes` are one file on every file system. */
export function extensionSqliteFileName(name: string) {
  return `${name.toLowerCase()}${EXTENSION_SQLITE_FILE_SUFFIX}`
}

/** The map key of a package: its id and scope. */
export function extensionSqliteOwnerKey(owner: ExtensionSqliteOwner) {
  return owner.packageScope.kind === OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND
    ? `global\0${owner.extensionId}`
    : `project\0${owner.packageScope.projectPath}\0${owner.extensionId}`
}
