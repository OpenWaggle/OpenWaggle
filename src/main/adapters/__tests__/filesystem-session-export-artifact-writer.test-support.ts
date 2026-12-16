import path from 'node:path'
import type { SessionExportManifest, SessionExportNodeRecord } from '@shared/types/session-export'
import type { SessionExportOperationRecord } from '../../ports/session-export-operation-repository'
import { createExclusiveFile } from '../protected-files/exclusive-files'
import { openGuardedFile } from '../protected-files/protected-files'

export const exportManifest: SessionExportManifest = {
  schemaVersion: 1,
  sessionId: 'session-1',
  title: 'Durable export',
  branchScope: 'tree',
  activeBranchId: 'branch-1',
  selectedBranchId: null,
  snapshot: { nodeHighWaterMark: 1, stateRevision: 2, queueRevision: 3, capturedAt: 4 },
  activeRunId: null,
  activeTurnIncomplete: false,
  queue: {
    state: 'running',
    pendingCount: 0,
    bodyScope: 'omitted-by-choice',
    omittedBodyCount: 0,
    items: [],
  },
}

export const exportRecords: readonly SessionExportNodeRecord[] = [
  {
    record: 'node',
    schemaVersion: 1,
    sessionId: 'session-1',
    nodeId: 'node-1',
    parentNodeId: null,
    branchHintId: 'branch-1',
    role: 'assistant',
    kind: 'message',
    timestampMs: 5,
    createdOrder: 1,
    content: { text: 'Ready.' },
    metadata: {},
  },
]

export function exportOperation(
  temporaryRoot: string,
  format: SessionExportOperationRecord['format'],
  filename: string,
) {
  const destinationPath = path.join(temporaryRoot, filename)
  const record: SessionExportOperationRecord = {
    exportOperationId: `export-${format}`,
    callerId: 'caller-1',
    sessionId: 'session-1',
    idempotencyKey: `key-${format}`,
    format,
    destinationPath,
    temporaryPath: `${destinationPath}.temporary`,
    overwriteExisting: false,
    status: 'running',
    cleanupPending: false,
    branchScope: 'tree',
    includeQueueBodies: false,
    resources: [],
    progress: { recordsWritten: 0, resourcesWritten: 0, bytesWritten: 0 },
    cancelRequested: false,
    createdAt: 1,
    updatedAt: 1,
  }
  return record
}

/** A file opened as the resource resolver opens it, with the size and identity it authorizes. */
export async function authorizedResource(filePath: string) {
  const sourceHandle = await openGuardedFile(filePath)
  const [status, identity] = await Promise.all([
    sourceHandle.status(),
    sourceHandle.exactIdentity(),
  ])
  return {
    sourceHandle,
    expectedSize: status.size,
    expectedIdentity: { dev: identity.device, ino: identity.inode },
  }
}

/** A new exclusive file holding `text`, open to read and write, as the export opens its own. */
export async function exclusiveFileWith(filePath: string, text = '') {
  const file = await createExclusiveFile(filePath, 0o600)
  const bytes = new TextEncoder().encode(text)
  if (bytes.byteLength > 0) await file.write(bytes, 0, bytes.byteLength, 0)
  return file
}
