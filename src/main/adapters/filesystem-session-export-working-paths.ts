import * as Effect from 'effect/Effect'
import type { SessionExportOperationRecord } from '../ports/session-export-operation-repository'
import { assertOperationPathScope } from './filesystem-session-export-artifact-support'
import { sha256 } from './platform/hashing'
import { platformPath } from '../platform/platform-services'
import { temporaryDirectory } from './platform/platform-info'
import { withFileSystem } from '../platform/platform-file-errors'

const OWNER_DIRECTORY_MODE = 0o700
const SCOPED_EXPORT_STAGING_DIRECTORY = `openwaggle-session-exports-${String(
  process.getuid?.() ?? 'local',
)}`

export function scopedExportWorkingRoot(operation: SessionExportOperationRecord) {
  const path = platformPath()
  const identity = sha256(operation.exportOperationId, 'hex')
  return path.join(temporaryDirectory(), SCOPED_EXPORT_STAGING_DIRECTORY, identity)
}

export async function prepareExportWorkingPaths(operation: SessionExportOperationRecord) {
  const path = platformPath()
  if (operation.destinationRoot) {
    throw new Error('Scoped exports must use unlinked descriptor-backed staging.')
  }
  await assertOperationPathScope(operation, operation.temporaryPath)
  await withFileSystem((fs) =>
    fs.makeDirectory(path.dirname(operation.destinationPath), { recursive: true }),
  )
  await assertOperationPathScope(operation, operation.destinationPath)
  await assertOperationPathScope(operation, operation.temporaryPath)
  await withFileSystem((fs) => fs.remove(operation.temporaryPath, { force: true }))
  const stagingPath = operation.format === 'bundle' ? `${operation.temporaryPath}.staging` : null
  if (stagingPath) {
    await withFileSystem((fs) =>
      Effect.andThen(
        fs.remove(stagingPath, { recursive: true, force: true }),
        fs.makeDirectory(stagingPath, { recursive: true, mode: OWNER_DIRECTORY_MODE }),
      ),
    )
  }
  return { workingRoot: null, artifactPath: operation.temporaryPath, stagingPath }
}

/** Removes `target` once it is checked to be inside the operation's authorized scope. */
export async function removeInOperationScope(
  operation: SessionExportOperationRecord,
  target: string,
  options: { readonly recursive: boolean },
) {
  await assertOperationPathScope(operation, target)
  await withFileSystem((fs) => fs.remove(target, { recursive: options.recursive, force: true }))
}

export async function discardOperationArtifacts(operation: SessionExportOperationRecord) {
  if (operation.destinationRoot) {
    await assertOperationPathScope(operation, operation.destinationPath)
    await withFileSystem((fs) =>
      fs.remove(scopedExportWorkingRoot(operation), { recursive: true, force: true }),
    )
    return
  }
  await removeInOperationScope(operation, operation.temporaryPath, { recursive: false })
  await removeInOperationScope(operation, `${operation.temporaryPath}.staging`, {
    recursive: true,
  })
}
