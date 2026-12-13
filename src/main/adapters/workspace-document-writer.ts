import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import type {
  WorkspaceDocumentApplyInput,
  WorkspaceDocumentApplyResult,
  WorkspaceDocumentChange,
  WorkspaceFileWriteInput,
  WorkspaceFileWriteResult,
} from '@shared/types/workspace-files'
import {
  diskContent,
  storeWorkspaceDocumentSession,
  workspaceDocumentSession,
} from './workspace-document-sessions'
import { workspaceFileRevision } from '../utils/workspace-file-revision'
import { encodeWorkspaceText } from './workspace-file-content'
import { resolveExistingWorkspaceFile } from './workspace-file-paths'
import { readWorkspaceFile } from './workspace-file-reader'
import { rememberWorkspaceFile } from './workspace-file-search'
import { withWorkspacePathLocks } from './workspace-path-locks'

function applyDocumentBatch(content: string, changes: readonly WorkspaceDocumentChange[]) {
  const ordered = [...changes].sort((left, right) => left.rangeOffset - right.rangeOffset)
  const parts: string[] = []
  let cursor = 0
  let projectedLength = content.length
  for (const change of ordered) {
    const end = change.rangeOffset + change.rangeLength
    if (change.rangeOffset < cursor || change.rangeLength < 0 || end > content.length) {
      throw new Error('Document edit ranges are invalid or overlap in the current version.')
    }
    projectedLength += change.text.length - change.rangeLength
    if (projectedLength > WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES) {
      return null
    }
    parts.push(content.slice(cursor, change.rangeOffset), change.text)
    cursor = end
  }
  parts.push(content.slice(cursor))
  return parts.join('')
}

function applyDocumentBatches(input: {
  readonly content: string
  readonly version: number
  readonly batches: WorkspaceDocumentApplyInput['batches']
}) {
  let nextContent = input.content
  let nextVersion = input.version
  for (const batch of input.batches) {
    if (batch.version !== nextVersion + 1) {
      return {
        status: 'out-of-sync' as const,
        message: 'Document edit versions must be contiguous and ordered.',
        expectedVersion: nextVersion + 1,
      }
    }
    const applied = applyDocumentBatch(nextContent, batch.changes)
    if (applied === null) return { status: 'too-large' as const }
    nextContent = applied
    nextVersion = batch.version
  }
  return { status: 'applied' as const, content: nextContent, version: nextVersion }
}

async function atomicWrite(filePath: string, content: Uint8Array, mode: number) {
  const temporaryPath = `${filePath}.openwaggle-${randomUUID()}.tmp`
  try {
    const handle = await fs.open(temporaryPath, 'wx', mode)
    try {
      await handle.writeFile(content)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(temporaryPath, filePath)
  } catch (error) {
    await fs.rm(temporaryPath, { force: true })
    throw error
  }
}

async function rehydrateWorkspaceDocumentSession(
  input: WorkspaceDocumentApplyInput,
  projectRoot: string,
  relativePath: string,
) {
  const reopened = await readWorkspaceFile(input)
  if (!('documentVersion' in reopened) || reopened.revision !== input.expectedRevision) {
    return undefined
  }
  const session = workspaceDocumentSession(projectRoot, relativePath)
  if (!session) return undefined
  session.version = input.baseVersion
  storeWorkspaceDocumentSession(session)
  return session
}

export async function applyWorkspaceDocumentEdits(input: WorkspaceDocumentApplyInput) {
  const initial = await resolveExistingWorkspaceFile(input)
  return withWorkspacePathLocks([initial.realFilePath], async () =>
    applyWorkspaceDocumentEditsLocked(input),
  )
}

async function applyWorkspaceDocumentEditsLocked(input: WorkspaceDocumentApplyInput) {
  const resolved = await resolveExistingWorkspaceFile(input)
  let session = workspaceDocumentSession(resolved.projectRoot, resolved.relativePath)
  if (!session) {
    session = await rehydrateWorkspaceDocumentSession(
      input,
      resolved.projectRoot,
      resolved.relativePath,
    )
  }
  if (!session || session.revision !== input.expectedRevision) {
    const result: WorkspaceDocumentApplyResult = {
      status: 'conflict',
      message: 'The document session is stale. Reload the file before saving edits.',
    }
    return result
  }
  if (session.version !== input.baseVersion) {
    const result: WorkspaceDocumentApplyResult = {
      status: 'out-of-sync',
      message: 'The edit batch does not continue the current document version.',
      expectedVersion: session.version,
    }
    return result
  }
  const diskData = await fs.readFile(resolved.realFilePath)
  const diskRevision = workspaceFileRevision(resolved.stats.mtimeMs, resolved.stats.size, diskData)
  if (diskRevision !== session.revision) {
    const result: WorkspaceDocumentApplyResult = {
      status: 'conflict',
      message: 'The file changed on disk. Compare it with your draft before choosing a version.',
    }
    return result
  }
  const applied = applyDocumentBatches({
    content: session.content,
    version: session.version,
    batches: input.batches,
  })
  if (applied.status === 'out-of-sync') return applied
  if (applied.status === 'too-large') {
    const result: WorkspaceDocumentApplyResult = {
      status: 'too-large',
      message: 'Focused file editing is limited to 1 MiB.',
    }
    return result
  }
  const nextLineEnding =
    input.normalizeLineEnding ?? session.editorConfigPolicy.lineEnding ?? session.lineEnding
  const nextEncoding =
    input.targetEncoding ?? session.editorConfigPolicy.encoding ?? session.encoding
  const encoded = encodeWorkspaceText(diskContent(applied.content, nextLineEnding), nextEncoding)
  if (encoded.byteLength > WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES) {
    const result: WorkspaceDocumentApplyResult = {
      status: 'too-large',
      message: 'Focused file editing is limited to 1 MiB.',
    }
    return result
  }
  await atomicWrite(resolved.realFilePath, encoded, resolved.stats.mode)
  const stats = await fs.stat(resolved.realFilePath)
  const revision = workspaceFileRevision(stats.mtimeMs, stats.size, encoded)
  session.content = applied.content
  session.version = applied.version
  session.revision = revision
  session.lineEnding = nextLineEnding
  session.encoding = nextEncoding
  storeWorkspaceDocumentSession(session)
  rememberWorkspaceFile(resolved.projectRoot, resolved.relativePath)
  const result: WorkspaceDocumentApplyResult = {
    status: 'saved',
    version: applied.version,
    size: stats.size,
    modifiedAt: stats.mtimeMs,
    revision,
    encoding: nextEncoding,
    lineEnding: nextLineEnding,
  }
  return result
}

export async function writeWorkspaceFile(input: WorkspaceFileWriteInput) {
  const initial = await resolveExistingWorkspaceFile(input)
  return withWorkspacePathLocks([initial.realFilePath], async () => writeWorkspaceFileLocked(input))
}

async function writeWorkspaceFileLocked(input: WorkspaceFileWriteInput) {
  const resolved = await resolveExistingWorkspaceFile(input)
  const currentContent =
    resolved.stats.size <= WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES
      ? await fs.readFile(resolved.realFilePath)
      : undefined
  const currentRevision = workspaceFileRevision(
    resolved.stats.mtimeMs,
    resolved.stats.size,
    currentContent,
  )
  if (currentRevision !== input.expectedRevision) {
    const result: WorkspaceFileWriteResult = {
      status: 'conflict',
      message: 'The file changed on disk. Reload it before saving your edits.',
    }
    return result
  }
  if (
    Buffer.byteLength(input.content, 'utf8') > WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES
  ) {
    const result: WorkspaceFileWriteResult = {
      status: 'too-large',
      message: 'Focused file editing is limited to 1 MiB.',
    }
    return result
  }
  await fs.writeFile(resolved.realFilePath, input.content, 'utf8')
  const stats = await fs.stat(resolved.realFilePath)
  rememberWorkspaceFile(resolved.projectRoot, resolved.relativePath)
  const result: WorkspaceFileWriteResult = {
    status: 'saved',
    size: stats.size,
    modifiedAt: stats.mtimeMs,
    revision: workspaceFileRevision(stats.mtimeMs, stats.size, Buffer.from(input.content, 'utf8')),
  }
  return result
}
