import type { SessionId } from '@shared/types/brand'
import type {
  SessionResource,
  SessionResourceActivity,
  SessionResourceActor,
  SessionResourceKind,
} from '@shared/types/session-resource'
import * as Effect from 'effect/Effect'
import type { SessionResourceRepositoryShape } from '../ports/session-resource-repository'
import type { SessionResourceStoreShape } from '../ports/session-resource-store'
import { sha256 as sha256Digest } from '../adapters/platform/hashing'
import { platformPath } from '../platform/platform-services'

export function sha256(bytes: Uint8Array) {
  return sha256Digest(bytes, 'hex')
}

function extensionForMimeType(mimeType: string) {
  if (mimeType === 'image/jpeg') return '.jpg'
  if (mimeType === 'image/webp') return '.webp'
  if (mimeType === 'image/gif') return '.gif'
  if (mimeType === 'image/svg+xml') return '.svg'
  return '.png'
}

export function imageFileName(title: string, mimeType: string) {
  const path = platformPath()
  return path.extname(title) ? title : `${title}${extensionForMimeType(mimeType)}`
}

export function occurrence(input: {
  readonly id: string
  readonly nodeId: string | null
  readonly actor: SessionResourceActor
  readonly activity: SessionResourceActivity
  readonly createdAt: number
  readonly branchId?: string | null
  readonly label?: string | null
  readonly locator?: string | null
  readonly displayName?: string | null
  readonly displayOrder?: number | null
}) {
  return {
    id: input.id,
    nodeId: input.nodeId,
    branchId: input.branchId ?? null,
    actor: input.actor,
    activity: input.activity,
    label: input.label ?? null,
    locator: input.locator ?? null,
    displayName: input.displayName ?? null,
    displayOrder: input.displayOrder ?? null,
    createdAt: input.createdAt,
  }
}

export function occurrenceId(input: {
  readonly sessionId: SessionId
  readonly nodeId: string | null
  readonly suffix: string
}) {
  return `${String(input.sessionId)}:${input.nodeId ?? 'unlinked'}:${input.suffix}`
}

export function inspectManagedCopy(
  repository: SessionResourceRepositoryShape,
  store: SessionResourceStoreShape,
  sessionId: SessionId,
  resourceId: string,
) {
  return Effect.gen(function* () {
    const location = yield* repository.getContentLocation(sessionId, resourceId)
    if (!location) return null
    const readable = yield* store.inspect(location.managedPath).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    )
    return { managedPath: location.managedPath, readable }
  })
}

export function removeReplacedCopy(
  store: SessionResourceStoreShape,
  previousPath: string | undefined,
  currentPath: string,
) {
  if (!previousPath || previousPath === currentPath) return Effect.void
  return store.remove(previousPath).pipe(Effect.catch(() => Effect.void))
}

export function reuseExistingAttachmentResource(input: {
  readonly sessionId: SessionId
  readonly mimeType: string
  readonly createdAt: number
  readonly canonicalKey: string
  readonly existing: SessionResource
  readonly storedPath: string
  readonly kind: SessionResourceKind
  readonly occurrence: ReturnType<typeof occurrence>
  readonly repository: SessionResourceRepositoryShape
  readonly store: SessionResourceStoreShape
}) {
  return input.repository
    .upsert({
      id: input.existing.id,
      sessionId: input.sessionId,
      canonicalKey: input.canonicalKey,
      kind: input.kind,
      title: input.existing.title,
      mimeType: input.existing.mimeType ?? input.mimeType,
      locator: input.existing.locator,
      managedPath: null,
      available: input.existing.available,
      occurrence: input.occurrence,
      createdAt: input.existing.createdAt,
      updatedAt: input.createdAt,
    })
    .pipe(Effect.flatMap(() => input.store.remove(input.storedPath)))
}

export function upsertCopyOnlyFileAttachmentResource(input: {
  readonly sessionId: SessionId
  readonly attachmentId: string
  readonly contentSha256?: string
  readonly name: string
  readonly mimeType: string
  readonly path: string
  readonly index: number
  readonly nodeId: string | null
  readonly branchId?: string | null
  readonly occurrenceId: string
  readonly createdAt: number
  readonly repository: SessionResourceRepositoryShape
}) {
  return Effect.gen(function* () {
    const canonicalKey = input.contentSha256
      ? `sha256:${input.contentSha256}`
      : `file-attachment:${input.attachmentId}`
    const existing = yield* input.repository.findByCanonicalKey(input.sessionId, canonicalKey)
    yield* input.repository.upsert({
      id: existing?.id ?? globalThis.crypto.randomUUID(),
      sessionId: input.sessionId,
      canonicalKey,
      kind: 'file',
      title: existing?.title ?? input.name,
      mimeType: existing?.mimeType ?? input.mimeType,
      locator: existing?.locator ?? input.path,
      managedPath: null,
      available: true,
      occurrence: occurrence({
        id: input.occurrenceId,
        nodeId: input.nodeId,
        ...(input.branchId === undefined ? {} : { branchId: input.branchId }),
        actor: 'user',
        activity: 'provided',
        label: input.name,
        locator: input.path,
        displayName: input.name,
        displayOrder: null,
        createdAt: input.createdAt,
      }),
      createdAt: existing?.createdAt ?? input.createdAt,
      updatedAt: input.createdAt,
    })
    return true
  })
}
