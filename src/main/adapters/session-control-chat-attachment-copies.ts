import type * as SqlClient from 'effect/sql/SqlClient'
import type { AttachmentKind } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import {
  ensureSessionAttachmentsDirectory,
  stagedAttachmentPathForId,
} from '../utils/attachment-temp-directory'
import {
  copyFileIntoFolder,
  fileHolds,
  fileMatchesFile,
  matchingCopyCandidates,
  writeChatFolderCopy,
} from '../utils/chat-folder-copy'

interface ChatFolderRow {
  readonly workspace_id: string
  readonly working_path: string
}

type CopySource =
  | { readonly type: 'bytes'; readonly bytes: Buffer }
  | { readonly type: 'staged-file'; readonly filePath: string }

/** An attachment as it was prepared: its name and immutable source (bytes or staged disk file). */
interface CopyableAttachment {
  readonly id: string
  readonly name: string
  readonly source: CopySource
}

/** A prepared attachment as the Host stored it. */
interface StoredAttachment {
  readonly id: string
  readonly kind: AttachmentKind
  readonly name: string
  readonly size_bytes: number
  readonly source_base64: string
}

/** Remembered copy file names for project Session redeliveries within one Host process. */
const deliveredProjectCopies = new Map<string, string>()

function projectDeliveryKey(sessionId: string, attachmentId: string) {
  return `${sessionId}\0${attachmentId}`
}

/** Evicts remembered copy paths for a deleted Session. */
export function forgetDeliveredProjectAttachmentCopies(sessionId: string) {
  const prefix = `${sessionId}\0`
  for (const key of deliveredProjectCopies.keys()) {
    if (key.startsWith(prefix)) deliveredProjectCopies.delete(key)
  }
}

function copySourceForRow(row: StoredAttachment) {
  if (row.kind === 'file' && row.source_base64 === '' && row.size_bytes > 0) {
    const staged: CopySource = { type: 'staged-file', filePath: stagedAttachmentPathForId(row.id) }
    return staged
  }
  const buffered: CopySource = { type: 'bytes', bytes: Buffer.from(row.source_base64, 'base64') }
  return buffered
}

function copyMatchesSource(candidatePath: string, source: CopySource) {
  return source.type === 'staged-file'
    ? fileMatchesFile(candidatePath, source.filePath)
    : fileHolds(candidatePath, source.bytes)
}

function writeSourceIntoFolder(folderPath: string, name: string, source: CopySource) {
  return source.type === 'staged-file'
    ? copyFileIntoFolder(folderPath, name, source.filePath)
    : writeChatFolderCopy(folderPath, name, source.bytes)
}

/** The Chat folder `sessionId` works in now, or null for a Session in a project (ADR 0076). */
function sessionChatFolder(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<ChatFolderRow>`
    SELECT workspace.id AS workspace_id, workspace.working_path
    FROM session_workspace_bindings AS binding
    JOIN workspace_resources AS workspace ON workspace.id = binding.workspace_id
    WHERE binding.session_id = ${sessionId} AND workspace.kind = 'chat-folder'
  `.pipe(Effect.map((rows) => rows[0] ?? null))
}

function copyAttachmentToChatFolder(
  sql: SqlClient.SqlClient,
  folder: ChatFolderRow,
  attachment: CopyableAttachment,
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const recorded = yield* sql<{ readonly file_name: string }>`
      SELECT file_name FROM chat_folder_attachments
      WHERE workspace_id = ${folder.workspace_id} AND attachment_id = ${attachment.id}
    `
    const recordedName = recorded[0]?.file_name
    if (recordedName !== undefined) {
      const recordedPath = path.join(folder.working_path, recordedName)
      // A copy the agent has since changed is its work, not this attachment.
      if (yield* Effect.promise(() => copyMatchesSource(recordedPath, attachment.source))) {
        return [attachment.id, recordedPath] as const
      }
    }
    const fileName = yield* Effect.tryPromise({
      try: () => writeSourceIntoFolder(folder.working_path, attachment.name, attachment.source),
      catch: (cause) =>
        new Error(`Could not copy ${attachment.name} into the Chat folder.`, { cause }),
    })
    yield* sql`
      INSERT INTO chat_folder_attachments (workspace_id, attachment_id, file_name, created_at)
      VALUES (${folder.workspace_id}, ${attachment.id}, ${fileName}, ${Date.now()})
      ON CONFLICT (workspace_id, attachment_id)
      DO UPDATE SET file_name = excluded.file_name, created_at = excluded.created_at
    `
    return [attachment.id, path.join(folder.working_path, fileName)] as const
  })
}

async function findExistingMatchingCopy(folderPath: string, name: string, source: CopySource) {
  const path = platformPath()
  const entries = await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readDirectory(folderPath)).pipe(
      Effect.orElseSucceed(() => {
        const empty: readonly string[] = []
        return empty
      }),
    ),
  )
  for (const candidate of matchingCopyCandidates(name, entries)) {
    if (await copyMatchesSource(path.join(folderPath, candidate), source)) {
      return candidate
    }
  }
  return null
}

function copyAttachmentToSessionFolder(
  sessionId: string,
  folderPath: string,
  attachment: CopyableAttachment,
) {
  const path = platformPath()
  const key = projectDeliveryKey(sessionId, attachment.id)
  return Effect.gen(function* () {
    const rememberedName = deliveredProjectCopies.get(key)
    if (rememberedName !== undefined) {
      const rememberedPath = path.join(folderPath, rememberedName)
      if (yield* Effect.promise(() => copyMatchesSource(rememberedPath, attachment.source))) {
        return [attachment.id, rememberedPath] as const
      }
    }
    const existingName = yield* Effect.promise(() =>
      findExistingMatchingCopy(folderPath, attachment.name, attachment.source),
    )
    if (existingName !== null) {
      deliveredProjectCopies.set(key, existingName)
      return [attachment.id, path.join(folderPath, existingName)] as const
    }
    const fileName = yield* Effect.tryPromise({
      try: () => writeSourceIntoFolder(folderPath, attachment.name, attachment.source),
      catch: (cause) =>
        new Error(`Could not copy ${attachment.name} into the Session attachment folder.`, {
          cause,
        }),
    })
    deliveredProjectCopies.set(key, fileName)
    return [attachment.id, path.join(folderPath, fileName)] as const
  })
}

/**
 * Copies each attachment delivered to a Chat into its Chat folder, one after another so numbered
 * names follow the message's order, and returns where each copy is. An attachment delivered again,
 * as when a failed steer is sent once more, keeps the copy it already has.
 */
function copyIntoChatFolder(
  sql: SqlClient.SqlClient,
  folder: ChatFolderRow,
  attachments: readonly CopyableAttachment[],
) {
  return Effect.forEach(attachments, (attachment) =>
    copyAttachmentToChatFolder(sql, folder, attachment),
  ).pipe(Effect.map((copies) => new Map(copies)))
}

/**
 * Copies copy-only `kind: 'file'` attachments delivered to a project Session into a Session-owned
 * folder under `userData/session-attachments/<sessionId>/`, outside any git checkout.
 */
function copyIntoSessionFolder(sessionId: string, attachments: readonly CopyableAttachment[]) {
  return Effect.gen(function* () {
    const folderPath = yield* Effect.tryPromise({
      try: () => ensureSessionAttachmentsDirectory(sessionId),
      catch: (cause) => new Error('Could not create the Session attachment folder.', { cause }),
    })
    const copies = yield* Effect.forEach(attachments, (attachment) =>
      copyAttachmentToSessionFolder(sessionId, folderPath, attachment),
    )
    return new Map(copies)
  })
}

/**
 * In a Chat every attachment also lands in the Chat folder; in a project Session every copy-only
 * `file` attachment (videos, spreadsheets, archives, binary files) lands in the Session's own
 * attachment folder under `userData` (ADR 0076 amendment). Each copied attachment receives
 * `copiedPath` so the agent is told where the copy is without touching the original or git tree.
 */
export function withChatFolderCopies<A extends { readonly id: string }>(
  sql: SqlClient.SqlClient,
  sessionId: string,
  rows: readonly StoredAttachment[],
  hydrated: readonly A[],
) {
  return Effect.gen(function* () {
    const folder = yield* sessionChatFolder(sql, sessionId)
    if (folder === null) {
      const fileRows = rows.filter((row) => row.kind === 'file')
      if (fileRows.length === 0) return hydrated
      const copies = yield* copyIntoSessionFolder(
        sessionId,
        fileRows.map((row) => ({
          id: row.id,
          name: row.name,
          source: copySourceForRow(row),
        })),
      )
      return hydrated.map((attachment) => {
        const copiedPath = copies.get(attachment.id)
        return copiedPath === undefined ? attachment : { ...attachment, copiedPath }
      })
    }
    const copies = yield* copyIntoChatFolder(
      sql,
      folder,
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        source: copySourceForRow(row),
      })),
    )
    return hydrated.map((attachment) => {
      const copiedPath = copies.get(attachment.id)
      return copiedPath === undefined ? attachment : { ...attachment, copiedPath }
    })
  })
}
