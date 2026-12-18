import * as Effect from 'effect/Effect'
import * as Equal from 'effect/Equal'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import { actionCatalogEditSchema, actionManifestSchema } from '@shared/schemas/action-definitions'
import type {
  ActionCatalogEdit,
  ActionManifest,
  PreparationReview,
} from '@shared/types/action-definitions'
import { enqueueProjectConfigWrite } from '../../config/project-config-write-queue'
import {
  editActionCatalog,
  type LocalActionDocument,
  type PendingActionPublication,
  resolveActionCatalog,
} from '../../domain/project-action-catalog'
import {
  durableDirectoryIdentityKey,
  type WorkspaceDirectoryIdentity,
} from '../../domain/workspace-generation'
import { runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import type { ActionCatalogScope } from '../../ports/action-catalog-service'
import { resolveOwningProjectPath } from '../git/owning-project-path'
import {
  actionContentRevision,
  readActionManifest,
  readActionWorkspaceIdentity,
} from './action-manifest-file'
import { actionPublicationRelativePath, createActionPublication } from './action-publication-files'
import { recoverActionPublication } from './action-publication-recovery'
import { migrateLegacyActionDocument } from './legacy-action-migration'
import {
  type ActionStatePersistence,
  localActionDocumentSchema,
  localActionStateSchema,
  type StoredActionState,
} from './local-action-state'

function publicationDetails(pending: PendingActionPublication) {
  return {
    ...(pending.publication
      ? { recoveryPath: actionPublicationRelativePath(pending.publication.id) }
      : {}),
    projectDraft: pending.nextShared,
    localDraft: pending.nextLocal.manifest,
  }
}

async function restorePreparationReviewState(
  persistence: ActionStatePersistence,
  projectPath: string,
  stored: StoredActionState,
  granted: PreparationReview,
  previous: PreparationReview | undefined,
) {
  const current = stored.state.document.reviews.find(
    (review) => review.definitionId === granted.definitionId,
  )
  if (stored.state.pending || !Equal.equals(current, granted)) {
    throw new Error(
      'Project Actions changed while undoing a failed preparation review. Reload and review the shared setup.',
    )
  }
  const document = decodeUnknownExactOrThrow(localActionDocumentSchema, {
    ...stored.state.document,
    reviews: [
      ...stored.state.document.reviews.filter(
        (review) => review.definitionId !== granted.definitionId,
      ),
      ...(previous ? [previous] : []),
    ],
  })
  await persistence.write(projectPath, stored.revision, { document, pending: null })
}

/**
 * The Session's folders, canonicalised, plus the folder that owns its Project actions (ADR 0073):
 * the main checkout for a linked worktree, the project folder itself otherwise. The Session's own
 * `projectPath` stays for `workspace_resources` rows, which are keyed by it and the workspace.
 */
interface OwnedActionScope extends ActionCatalogScope {
  readonly owningPath: string
}

async function serializedActionCatalog<T>(
  scope: ActionCatalogScope,
  operation: (owned: OwnedActionScope) => Promise<T>,
) {
  // In the case the file system stores, so two spellings of one folder share a key.
  const [projectPath, workspacePath] = await runPlatformEffect(
    Effect.all([realPathAsStored(scope.projectPath), realPathAsStored(scope.workspacePath)], {
      concurrency: 'unbounded',
    }),
  )
  const owningPath = await resolveOwningProjectPath(projectPath)
  // Two spellings of one project share one queue entry, so they cannot race.
  return enqueueProjectConfigWrite(`actions:${owningPath}`, () =>
    operation({ projectPath, workspacePath, owningPath }),
  )
}

interface SharedPublicationInput {
  readonly stored: StoredActionState
  readonly shared: { readonly revision: string }
  readonly workspaceIdentity: WorkspaceDirectoryIdentity
  readonly next: { readonly shared: ActionManifest; readonly document: LocalActionDocument }
}

/** Journals a shared change, then installs it into the owning project's own folder. */
async function publishSharedDefinitions(
  persistence: ActionStatePersistence,
  scope: OwnedActionScope,
  { stored, shared, workspaceIdentity, next }: SharedPublicationInput,
) {
  // The Session's Workspace must be usable; its row is keyed by the Session's own paths.
  const sessionResource = await persistence.readWorkspace(scope.projectPath, scope.workspacePath)
  // The file is published into the owning project's folder, which is what a journal pins.
  const target = scope.owningPath
  const [targetResource, targetIdentity] = await Promise.all([
    persistence.readWorkspace(target, target),
    readActionWorkspaceIdentity(target),
  ])
  if ((sessionResource && !sessionResource.ready) || (targetResource && !targetResource.ready)) {
    throw new Error(
      'This Project Actions Workspace is no longer available. Your draft has been kept.',
    )
  }
  if (!targetIdentity) {
    throw new Error(
      'The project folder that owns these Project Actions is no longer available. Your draft has been kept.',
    )
  }
  const publication = await createActionPublication(target, async () => {
    const [current, currentTarget] = await Promise.all([
      readActionWorkspaceIdentity(scope.workspacePath),
      readActionWorkspaceIdentity(target),
    ])
    if (
      JSON.stringify(current) !== JSON.stringify(workspaceIdentity) ||
      JSON.stringify(currentTarget) !== JSON.stringify(targetIdentity)
    ) {
      throw new Error('The publication Workspace changed. Your draft has been kept.')
    }
  })
  const pending = decodeUnknownExactOrThrow(localActionStateSchema, {
    document: stored.state.document,
    pending: {
      workspacePath: target,
      publication,
      workspaceIdentity: { ...targetIdentity, resourceId: targetResource?.id ?? null },
      previousSharedRevision: shared.revision,
      nextShared: next.shared,
      nextLocal: next.document,
    },
  })
  const journaled = await persistence.write(target, stored.revision, pending)
  await recoverActionPublication(persistence, target, journaled)
}

export function createActionCatalog(persistence: ActionStatePersistence) {
  async function load(scope: OwnedActionScope) {
    const { owningPath } = scope
    const workspaceIdentity = await readActionWorkspaceIdentity(scope.workspacePath)
    if (!workspaceIdentity) {
      throw new Error('This Project Actions Workspace is no longer available.')
    }
    let stored = await persistence.read(owningPath)
    if (!stored) {
      const document = decodeUnknownExactOrThrow(
        localActionDocumentSchema,
        await migrateLegacyActionDocument(owningPath),
      )
      await persistence.write(owningPath, 0, { document, pending: null })
      // Re-read the committed destination before treating migration as complete.
      const verified = await persistence.read(owningPath)
      if (!verified || JSON.stringify(verified.state.document) !== JSON.stringify(document)) {
        throw new Error(
          'Project Actions migration could not be verified. Legacy settings remain intact.',
        )
      }
      stored = verified
    }
    stored = await recoverActionPublication(persistence, owningPath, stored)
    // The shared file is the owning project's, never the workspace's own copy of it.
    const shared = await readActionManifest(owningPath)
    const revision = actionContentRevision(
      // The device number changes across reboots, so the token follows the durable identity.
      `${scope.workspacePath}:${durableDirectoryIdentityKey(workspaceIdentity)}:${stored.revision}:${shared.revision}`,
    )
    return { stored, shared, revision, workspaceIdentity }
  }

  async function readCurrent(scope: OwnedActionScope) {
    const { stored, shared, revision } = await load(scope)
    const catalog = resolveActionCatalog(stored.state.document, shared.manifest, revision)
    const pending = stored.state.pending
    return pending ? { ...catalog, pendingPublication: publicationDetails(pending) } : catalog
  }

  return {
    read: (scope: ActionCatalogScope) => serializedActionCatalog(scope, readCurrent),
    restorePreparationReview: (
      scope: ActionCatalogScope,
      granted: PreparationReview,
      previous: PreparationReview | undefined,
    ) =>
      serializedActionCatalog(scope, async (canonical) => {
        const { stored } = await load(canonical)
        await restorePreparationReviewState(
          persistence,
          canonical.owningPath,
          stored,
          granted,
          previous,
        )
        return readCurrent(canonical)
      }),
    edit: (scope: ActionCatalogScope, expectedRevision: string, rawEdit: ActionCatalogEdit) =>
      serializedActionCatalog(scope, async (canonical) => {
        const edit = decodeUnknownExactOrThrow(actionCatalogEditSchema, rawEdit)
        const { stored, shared, revision, workspaceIdentity } = await load(canonical)
        if (revision !== expectedRevision) {
          throw new Error(
            'Project Actions changed since this editor was opened. Your draft has been kept; reload before saving.',
          )
        }
        if (edit.type === 'discard-publication') {
          await persistence.write(canonical.owningPath, stored.revision, {
            document: stored.state.document,
            pending: null,
          })
          return readCurrent(canonical)
        }
        if (stored.state.pending) {
          throw new Error(
            'An interrupted save conflicts with an external edit. Review the retained drafts before discarding the pending publication.',
          )
        }
        const next = editActionCatalog(stored.state.document, shared.manifest, edit)
        decodeUnknownExactOrThrow(localActionDocumentSchema, next.document)
        decodeUnknownExactOrThrow(actionManifestSchema, next.shared)
        if (JSON.stringify(next.shared) === JSON.stringify(shared.manifest)) {
          await persistence.write(canonical.owningPath, stored.revision, {
            document: next.document,
            pending: null,
          })
        } else {
          await publishSharedDefinitions(persistence, canonical, {
            stored,
            shared,
            workspaceIdentity,
            next,
          })
        }
        return readCurrent(canonical)
      }),
  }
}
