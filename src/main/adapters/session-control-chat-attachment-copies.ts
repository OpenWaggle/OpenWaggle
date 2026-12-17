import type * as SqlClient from 'effect/sql/SqlClient'
import type { AttachmentKind } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import { fileHolds, writeChatFolderCopy } from '../utils/chat-folder-copy'
import { platformPath } from '../platform/platform-services'

interface ChatFolderRow {
  readonly workspace_id: string
  readonly working_path: string
}

/** An attachment as it was prepared: its name and its immutable bytes. */
interface ChatFolderAttachment {
  readonly id: string
  readonly name: string
  readonly bytes: Buffer
}

/** A prepared attachment as the Host stored it. */
interface StoredChatAttachment {
  readonly id: string
  readonly kind: AttachmentKind
  readonly name: string
  readonly source_base64: string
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

function copyAttachment(
  sql: SqlClient.SqlClient,
  folder: ChatFolderRow,
  attachment: ChatFolderAttachment,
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
      if (yield* Effect.promise(() => fileHolds(recordedPath, attachment.bytes))) {
        return [attachment.id, recordedPath] as const
      }
    }
    const fileName = yield* Effect.tryPromise({
      try: () => writeChatFolderCopy(folder.working_path, attachment.name, attachment.bytes),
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

/**
 * Copies each attachment delivered to a Chat into its Chat folder, one after another so numbered
 * names follow the message's order, and returns where each copy is. An attachment delivered again,
 * as when a failed steer is sent once more, keeps the copy it already has.
 */
function copyIntoChatFolder(
  sql: SqlClient.SqlClient,
  folder: ChatFolderRow,
  attachments: readonly ChatFolderAttachment[],
) {
  return Effect.forEach(attachments, (attachment) => copyAttachment(sql, folder, attachment)).pipe(
    Effect.map((copies) => new Map(copies)),
  )
}

/**
 * In a Chat every attachment also lands in the Chat folder, and the agent is told where (ADR
 * 0076). Only a Chat takes a `file`, which the reader refused and which reaches the agent only as
 * that copy.
 */
export function withChatFolderCopies<A extends { readonly id: string }>(
  sql: SqlClient.SqlClient,
  sessionId: string,
  rows: readonly StoredChatAttachment[],
  hydrated: readonly A[],
) {
  return Effect.gen(function* () {
    const folder = yield* sessionChatFolder(sql, sessionId)
    if (folder === null) {
      const unreadable = rows.find((row) => row.kind === 'file')
      return unreadable
        ? yield* Effect.fail(
            new Error(`OpenWaggle cannot read ${unreadable.name}; only a chat accepts it.`),
          )
        : hydrated
    }
    const copies = yield* copyIntoChatFolder(
      sql,
      folder,
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        bytes: Buffer.from(row.source_base64, 'base64'),
      })),
    )
    return hydrated.map((attachment) => {
      const chatFolderCopyPath = copies.get(attachment.id)
      return chatFolderCopyPath === undefined ? attachment : { ...attachment, chatFolderCopyPath }
    })
  })
}
