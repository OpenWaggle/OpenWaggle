import { Schema, safeDecodeUnknown } from '@shared/schema'
import {
  WORKSPACE_TEXT_ENCODINGS,
  type WorkspaceDocumentApplyInput,
  type WorkspaceFileWriteInput,
} from '@shared/types/workspace-files'
import { invokeConfiguredHostUiRaw } from '../application/gui-session-command-router'
import { createLogger } from '../logger'
import { LocalSessionClientTimeoutError } from '../session-host/local-session-client-protocol-error'
import { isLocalSessionHostUnavailable } from '../session-host/local-session-host-launcher'
import { workspaceFileRevisionHolds } from '../utils/workspace-file-revision'
import { GuiSessionHostNotAttachedError } from './gui-session-host-not-attached-error'

/**
 * Sends a save to the Session Host (ADR 0079). The Host finishes a save once it started, even
 * when the connection closes before its answer, so a lost answer may hide a save on disk: the
 * editor would keep the old revision and report its own next save as a conflict. After a
 * transport failure the window reads the file again through the Host and, when the disk holds
 * what was sent, answers the save as the Host would have.
 */

const logger = createLogger('workspace-file-save-relay')

type SaveChannel = 'workspace-files:write' | 'workspace-files:apply-document-edits'

/** The connection failed or timed out; the Host may have run the save. */
function answerLost(error: unknown) {
  return error instanceof LocalSessionClientTimeoutError || isLocalSessionHostUnavailable(error)
}

/** The parts of a text read that tell whether a save landed; any other read decodes to null. */
const textReadSchema = Schema.Struct({
  revision: Schema.String,
  documentVersion: Schema.Number,
  size: Schema.Number,
  modifiedAt: Schema.Number,
  fidelity: Schema.Struct({
    encoding: Schema.Literals(WORKSPACE_TEXT_ENCODINGS),
    lineEnding: Schema.Literals(['lf', 'crlf']),
  }),
})

async function readAgain(input: { readonly projectPath: string; readonly path: string }) {
  const remote = await invokeConfiguredHostUiRaw('workspace-files:read', [
    input.projectPath,
    input.path,
  ])
  if (!remote.handled) return null
  const decoded = safeDecodeUnknown(textReadSchema, remote.result)
  return decoded.success ? decoded.data : null
}

/** A write landed when the file holds exactly its bytes. */
async function landedWrite(input: WorkspaceFileWriteInput) {
  const read = await readAgain(input)
  if (!read || !workspaceFileRevisionHolds(read.revision, Buffer.from(input.content, 'utf8'))) {
    return null
  }
  return {
    status: 'saved' as const,
    size: read.size,
    modifiedAt: read.modifiedAt,
    revision: read.revision,
  }
}

/**
 * Document edits landed when the Host's document for the file moved past the revision they
 * started from and stands at their last version, which only applying them reaches: a read of a
 * file the Host did not change keeps the base version, and a file changed by anything else
 * starts again at version 0.
 */
async function landedDocumentEdits(input: WorkspaceDocumentApplyInput) {
  const lastVersion = input.batches.at(-1)?.version
  if (lastVersion === undefined) return null
  const read = await readAgain(input)
  if (!read || read.revision === input.expectedRevision || read.documentVersion !== lastVersion) {
    return null
  }
  return {
    status: 'saved' as const,
    version: read.documentVersion,
    size: read.size,
    modifiedAt: read.modifiedAt,
    revision: read.revision,
    encoding: read.fidelity.encoding,
    lineEnding: read.fidelity.lineEnding,
  }
}

function landedSave(
  channel: SaveChannel,
  input: WorkspaceFileWriteInput | WorkspaceDocumentApplyInput,
) {
  if (channel === 'workspace-files:write' && 'content' in input) return landedWrite(input)
  if (channel === 'workspace-files:apply-document-edits' && 'batches' in input) {
    return landedDocumentEdits(input)
  }
  return Promise.resolve(null)
}

/** The Host's answer to a save, or the save found on disk after its answer was lost. */
export async function saveThroughHost(
  channel: SaveChannel,
  input: WorkspaceFileWriteInput | WorkspaceDocumentApplyInput,
) {
  try {
    const remote = await invokeConfiguredHostUiRaw(channel, [input])
    if (!remote.handled) throw new GuiSessionHostNotAttachedError(channel)
    return remote.result
  } catch (error) {
    if (!answerLost(error)) throw error
    const landed = await landedSave(channel, input).catch((readError: unknown) => {
      logger.warn('A save whose answer was lost could not be checked', {
        channel,
        error: readError instanceof Error ? readError.message : String(readError),
      })
      return null
    })
    if (!landed) throw error
    logger.info('A save whose answer was lost is on disk', { channel })
    return landed
  }
}
