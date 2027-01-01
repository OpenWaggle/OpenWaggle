import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { SessionResource, SessionResourceKind } from '@shared/types/session-resource'
import * as Effect from 'effect/Effect'
import {
  SessionResourceRepository,
  type SessionResourceRepositoryShape,
} from '../ports/session-resource-repository'
import {
  SessionResourceStore,
  type SessionResourceStoreShape,
  type StoredSessionResourceFile,
} from '../ports/session-resource-store'
import { classifyStoredAttachment } from './session-resource-capture-attachment-classification'
import { maxCapturedAttachmentBytes } from './session-resource-capture-attachment-limit'
import { repairManagedAttachment } from './session-resource-capture-attachment-repair'
import { findUnavailableAttachment } from './session-resource-capture-attachment-unavailable'
import {
  inspectManagedCopy,
  occurrence,
  occurrenceId,
  removeReplacedCopy,
  reuseExistingAttachmentResource,
  upsertCopyOnlyFileAttachmentResource,
} from './session-resource-capture-shared'

export interface CaptureAttachmentInput {
  readonly sessionId: SessionId
  readonly runId: string
  readonly attachment: AgentSendPayload['attachments'][number]
  readonly index: number
  readonly nodeId: string | null
  readonly createdAt: number
  readonly branchId?: string | null
  /** Existing occurrence whose missing managed copy should be repaired from the original path. */
  readonly repairResource?: SessionResource
}

export function attachmentOccurrenceId(input: CaptureAttachmentInput) {
  return occurrenceId({
    ...input,
    suffix: `provided:attachment:${input.attachment.id}:${String(input.index)}`,
  })
}

function attachmentKind(input: CaptureAttachmentInput, imageBytesValidated: boolean) {
  return input.attachment.kind === 'image' && imageBytesValidated
    ? ('image' as const)
    : ('file' as const)
}

function attachmentOccurrence(input: CaptureAttachmentInput, id: string) {
  return occurrence({
    id,
    nodeId: input.nodeId,
    ...(input.branchId === undefined ? {} : { branchId: input.branchId }),
    actor: 'user',
    activity: 'provided',
    label: input.attachment.name,
    locator: input.attachment.path,
    displayName: input.attachment.name,
    displayOrder: input.attachment.kind === 'image' ? input.index : null,
    createdAt: input.createdAt,
  })
}

function storeAttachment(
  input: CaptureAttachmentInput,
  id: string,
  resourceId: string,
  fallbackCanonicalKey: string,
  repository: SessionResourceRepositoryShape,
  store: SessionResourceStoreShape,
) {
  return store
    .storeFile({
      sessionId: input.sessionId,
      resourceId,
      fileName: input.attachment.name,
      sourcePath: input.attachment.path,
      expectedSizeBytes: input.attachment.sizeBytes,
      ...(input.attachment.contentSha256 === undefined
        ? {}
        : { expectedSha256: input.attachment.contentSha256 }),
      maxSizeBytes: maxCapturedAttachmentBytes(input.attachment),
    })
    .pipe(
      Effect.map((stored) => ({ _tag: 'Stored' as const, stored })),
      Effect.catch(() =>
        repository
          .upsert({
            id: resourceId,
            sessionId: input.sessionId,
            canonicalKey: fallbackCanonicalKey,
            // A missing copy cannot be byte-validated, so never expose it as renderable image data.
            kind: attachmentKind(input, false),
            title: input.attachment.name,
            mimeType: input.attachment.mimeType,
            locator: input.attachment.path,
            managedPath: null,
            available: false,
            occurrence: attachmentOccurrence(input, id),
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          })
          .pipe(Effect.as({ _tag: 'Unavailable' as const })),
      ),
    )
}

function restoreUnavailableAttachment(
  input: CaptureAttachmentInput,
  id: string,
  unavailableResource: SessionResource,
  stored: StoredSessionResourceFile,
  kind: SessionResourceKind,
  repository: SessionResourceRepositoryShape,
  store: SessionResourceStoreShape,
) {
  return Effect.gen(function* () {
    const canonicalKey = `sha256:${stored.sha256}`
    const rekeyed = yield* repository.rekey({
      sessionId: input.sessionId,
      resourceId: unavailableResource.id,
      canonicalKey,
      updatedAt: input.createdAt,
    })
    const existingCopy = yield* inspectManagedCopy(repository, store, input.sessionId, rekeyed.id)
    if (rekeyed.id !== unavailableResource.id && existingCopy?.readable) {
      yield* reuseExistingAttachmentResource({
        sessionId: input.sessionId,
        mimeType: input.attachment.mimeType,
        createdAt: input.createdAt,
        canonicalKey,
        existing: rekeyed,
        storedPath: stored.path,
        kind,
        occurrence: attachmentOccurrence(input, id),
        repository,
        store,
      })
      return
    }

    yield* repository.upsert({
      id: rekeyed.id,
      sessionId: input.sessionId,
      canonicalKey,
      kind,
      title: input.attachment.name,
      mimeType: input.attachment.mimeType,
      locator: input.attachment.path,
      managedPath: stored.path,
      available: true,
      occurrence: attachmentOccurrence(input, id),
      createdAt: rekeyed.createdAt,
      updatedAt: input.createdAt,
    })
    // A canonical-key conflict may retain another resource id while adopting this managed path.
    // The copied file therefore belongs to the returned row regardless of which id won.
    yield* removeReplacedCopy(store, existingCopy?.managedPath, stored.path)
  }).pipe(Effect.tapError(() => store.remove(stored.path).pipe(Effect.catch(() => Effect.void))))
}

function captureStoredAttachment(
  input: CaptureAttachmentInput,
  id: string,
  resourceId: string,
  stored: StoredSessionResourceFile,
  kind: SessionResourceKind,
  repository: SessionResourceRepositoryShape,
  store: SessionResourceStoreShape,
) {
  return Effect.gen(function* () {
    const canonicalKey = `sha256:${stored.sha256}`
    const existing = yield* repository.findByCanonicalKey(input.sessionId, canonicalKey)
    const existingCopy = existing
      ? yield* inspectManagedCopy(repository, store, input.sessionId, existing.id)
      : null
    if (existing && existingCopy?.readable) {
      yield* reuseExistingAttachmentResource({
        sessionId: input.sessionId,
        mimeType: input.attachment.mimeType,
        createdAt: input.createdAt,
        canonicalKey,
        existing,
        storedPath: stored.path,
        kind,
        occurrence: attachmentOccurrence(input, id),
        repository,
        store,
      })
      return
    }
    yield* repository
      .upsert({
        id: resourceId,
        sessionId: input.sessionId,
        canonicalKey,
        kind,
        title: input.attachment.name,
        mimeType: input.attachment.mimeType,
        locator: input.attachment.path,
        managedPath: stored.path,
        available: true,
        occurrence: attachmentOccurrence(input, id),
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      })
      .pipe(Effect.tapError(() => store.remove(stored.path).pipe(Effect.catch(() => Effect.void))))
    // SQLite retains the canonical row id but updates it to this replacement managed path.
    // Deleting by id mismatch would leave an available resource pointing at a missing file.
    yield* removeReplacedCopy(store, existingCopy?.managedPath, stored.path)
  })
}

function captureManagedAttachment(
  input: CaptureAttachmentInput,
  id: string,
  fallbackCanonicalKey: string,
  unavailableResource: SessionResource | null,
  repository: SessionResourceRepositoryShape,
) {
  return Effect.gen(function* () {
    const store = yield* SessionResourceStore
    const isUnavailable = unavailableResource?.available === false
    const resourceId = isUnavailable ? unavailableResource.id : globalThis.crypto.randomUUID()
    const key = isUnavailable ? unavailableResource.canonicalKey : fallbackCanonicalKey
    const storedResult = yield* storeAttachment(input, id, resourceId, key, repository, store)
    if (storedResult._tag === 'Unavailable') return false
    const kind = yield* classifyStoredAttachment(input.attachment, storedResult.stored, store)
    if (isUnavailable) {
      yield* restoreUnavailableAttachment(
        input,
        id,
        unavailableResource,
        storedResult.stored,
        kind,
        repository,
        store,
      )
      return true
    }
    yield* captureStoredAttachment(
      input,
      id,
      resourceId,
      storedResult.stored,
      kind,
      repository,
      store,
    )
    return true
  })
}

export function captureAttachment(input: CaptureAttachmentInput) {
  return Effect.gen(function* () {
    const repository = yield* SessionResourceRepository
    const id = attachmentOccurrenceId(input)
    const fallbackCanonicalKey = `unavailable-attachment:${id}`
    const unavailableResource = yield* findUnavailableAttachment(
      repository,
      {
        sessionId: input.sessionId,
        sourcePath: input.attachment.path,
        ...(input.repairResource === undefined ? {} : { repairResource: input.repairResource }),
      },
      id,
      fallbackCanonicalKey,
    )
    if (input.repairResource?.available) {
      return yield* repairManagedAttachment(
        input,
        id,
        input.repairResource,
        repository,
        yield* SessionResourceStore,
      )
    }
    const occurrenceExists = yield* repository.hasOccurrence(input.sessionId, id)
    if (occurrenceExists && unavailableResource?.available !== false) return false
    if (input.attachment.kind === 'file') {
      return yield* upsertCopyOnlyFileAttachmentResource({
        ...input.attachment,
        sessionId: input.sessionId,
        attachmentId: input.attachment.id,
        index: input.index,
        nodeId: input.nodeId,
        ...(input.branchId === undefined ? {} : { branchId: input.branchId }),
        occurrenceId: id,
        createdAt: input.createdAt,
        repository,
      })
    }
    return yield* captureManagedAttachment(
      input,
      id,
      fallbackCanonicalKey,
      unavailableResource,
      repository,
    )
  })
}
