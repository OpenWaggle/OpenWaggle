import { assertSessionExportBranchSelection } from '@shared/session-export-selection'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_EXPORT_OPERATION_QUERY_LIMIT } from '@shared/types/session-export-operation'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import type { SessionsToolParameters } from './sessions-tool-parameters'
import type { SessionsToolSource } from './sessions-tool-payload'
import { platformPath } from '../../platform/platform-services'

type ExportOperationInput = Extract<
  SessionsToolParameters,
  {
    action: 'export_create' | 'export_cancel' | 'exports_list' | 'exports_read' | 'exports_wait'
  }
>

function destinationPath(input: string, source: SessionsToolSource) {
  const path = platformPath()
  const workspace = path.resolve(source.workingDirectory ?? process.cwd())
  const destination = path.resolve(workspace, input)
  const relative = path.relative(workspace, destination)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('hive export_create destinationPath must stay inside this workspace.')
  }
  return destination
}

function exportControlPayload(
  input: Extract<ExportOperationInput, { action: 'export_create' | 'export_cancel' }>,
  source: SessionsToolSource,
) {
  const base = {
    contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
    requestId: globalThis.crypto.randomUUID(),
    idempotencyKey: input.idempotencyKey ?? globalThis.crypto.randomUUID(),
  }
  if (input.action === 'export_cancel') {
    const payload: LocalSessionCommandPayload = {
      contract: 'session-control-v2',
      request: {
        ...base,
        command: {
          operation: 'export-cancel' as const,
          sessionId: input.sessionId,
          exportOperationId: input.exportOperationId,
        },
      },
    }
    return payload
  }
  const branchScope = input.branchScope ?? 'active-branch'
  assertSessionExportBranchSelection({
    branchScope,
    ...(input.branchId ? { branchId: input.branchId } : {}),
  })
  const payload: LocalSessionCommandPayload = {
    contract: 'session-control-v2',
    request: {
      ...base,
      command: {
        operation: 'export-create' as const,
        sessionId: input.sessionId,
        format: input.format ?? 'jsonl',
        destinationPath: destinationPath(input.destinationPath, source),
        branchScope,
        ...(input.branchId ? { branchId: input.branchId } : {}),
        ...(input.includeQueueBodies ? { includeQueueBodies: true } : {}),
        ...(input.overwriteExisting ? { overwriteExisting: true } : {}),
        ...(input.resources?.length
          ? {
              resources: input.resources.map((resourcePath) => ({
                kind: 'workspace-file' as const,
                path: resourcePath,
              })),
            }
          : {}),
      },
    },
  }
  return payload
}

function exportQueryPayload(
  input: Extract<
    ExportOperationInput,
    { action: 'exports_list' | 'exports_read' | 'exports_wait' }
  >,
) {
  const query =
    input.action === 'exports_list'
      ? {
          operation: 'exports-list' as const,
          sessionId: input.sessionId,
          limit: input.limit ?? SESSION_EXPORT_OPERATION_QUERY_LIMIT,
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.statuses?.length ? { statuses: [...new Set(input.statuses)] } : {}),
          ...(input.includeQueueBodies ? { includeQueueBodies: true } : {}),
        }
      : input.action === 'exports_read'
        ? {
            operation: 'exports-read' as const,
            sessionId: input.sessionId,
            exportOperationId: input.exportOperationId,
            ...(input.includeQueueBodies ? { includeQueueBodies: true } : {}),
          }
        : {
            operation: 'exports-wait' as const,
            sessionId: input.sessionId,
            exportOperationId: input.exportOperationId,
            timeoutMs: input.timeoutMs,
            ...(input.after ? { after: input.after } : {}),
            ...(input.includeQueueBodies ? { includeQueueBodies: true } : {}),
          }
  const payload: LocalSessionCommandPayload = {
    contract: 'session-query-v2',
    request: {
      contractVersion: SESSION_QUERY_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      query,
    },
  }
  return payload
}

export function isSessionsToolExportOperation(
  input: SessionsToolParameters,
): input is ExportOperationInput {
  return new Set([
    'export_create',
    'export_cancel',
    'exports_list',
    'exports_read',
    'exports_wait',
  ]).has(input.action)
}

export function buildSessionsToolExportOperationPayload(
  input: ExportOperationInput,
  source: SessionsToolSource,
) {
  return input.action === 'export_create' || input.action === 'export_cancel'
    ? exportControlPayload(input, source)
    : exportQueryPayload(input)
}
