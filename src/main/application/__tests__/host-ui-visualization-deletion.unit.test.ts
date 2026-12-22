import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, expect, it, vi } from 'vitest'
import { makeFilesystemInlineVisualizationService } from '../../adapters/filesystem-inline-visualization-service'
import { createFileSeenNotesStore } from '../../adapters/memory/file-seen-notes-store'
import { SessionProjectionRepositoryError } from '../../errors'
import { HiveAncestry } from '../../ports/hive-ancestry'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import {
  NOTHING_KEPT,
  type SessionDeletionOptions,
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../ports/session-projection-repository'
import { SeenNotesStore } from '../../ports/seen-notes-store'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import {
  SessionSettingsRepository,
  type SessionSettingsRepositoryShape,
} from '../../ports/session-settings-repository'
import {
  ThinkingLevelDefaultService,
  type ThinkingLevelDefaultServiceShape,
} from '../../ports/thinking-level-default-service'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { hasAnyActiveRun, reserveActiveSessionRun } from '../active-session-runs'
import { dispatchHostBackedSessionGuiOperation } from '../host-ui-session-operation-dispatcher'
import { prepareInlineVisualizationSourceOwner } from '../inline-visualization-source-owner'
import { NoopSessionDesktopLayer } from './desktop-service-test-layer'
import { settingsLayer } from './local-session-command-dispatcher.test-support'
import { UnboundWorkspaceTestLayer } from './unbound-workspace-test-layer'

let temporaryRoot = ''
afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
})

async function prepareDeletion(
  deleteProjection: ReturnType<SessionProjectionRepositoryShape['delete']> = Effect.succeed(
    NOTHING_KEPT,
  ),
  ancestors: readonly string[] | Error = [],
) {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-viz-delete-'))
  const sessionId = SessionId('host-deleted-session')
  const visualizations = makeFilesystemInlineVisualizationService(temporaryRoot)
  const directory = await Effect.runPromise(visualizations.prepareSession(sessionId))
  const sourcePath = path.join(directory, 'private-map.html')
  await fs.writeFile(sourcePath, '<main>Session data</main>')
  // What the Session was shown of its notes (#622), which goes with it.
  const seenNotes = createFileSeenNotesStore(path.join(temporaryRoot, 'seen-notes'))
  await Effect.runPromise(seenNotes.update(sessionId, () => ({ revision: 1, notes: [] })))
  let ownerExists = true
  const deleteOptions: unknown[] = []
  const layer = Layer.mergeAll(
    UnboundWorkspaceTestLayer,
    NoopSessionDesktopLayer,
    settingsLayer,
    Layer.succeed(SessionSettingsRepository, fromPartial<SessionSettingsRepositoryShape>({})),
    Layer.succeed(ThinkingLevelDefaultService, fromPartial<ThinkingLevelDefaultServiceShape>({})),
    Layer.succeed(InlineVisualizationService, visualizations),
    Layer.succeed(SeenNotesStore, seenNotes),
    // The lineage row goes with the Session, so a later read would find no ancestor.
    Layer.succeed(HiveAncestry, {
      ancestorsOf: () =>
        ancestors instanceof Error
          ? Effect.fail(ancestors)
          : Effect.succeed(ownerExists ? ancestors : []),
      ancestorsWithWorkerActivitySince: () => Effect.succeed([]),
    }),
    Layer.succeed(
      SessionRepository,
      fromPartial<SessionRepositoryShape>({
        // A Session with no Workers: its deletion is the one Host command.
        listHiveSubtree: () => Effect.succeed([]),
        listByIds: () =>
          Effect.succeed(
            ownerExists
              ? [{ id: sessionId, projectPath: null, title: 'Session', createdAt: 1, updatedAt: 1 }]
              : [],
          ),
      }),
    ),
    Layer.succeed(
      SessionProjectionRepository,
      fromPartial<SessionProjectionRepositoryShape>({
        delete: (_id: SessionId, options?: SessionDeletionOptions) =>
          deleteProjection.pipe(
            Effect.tap(() => Effect.sync(() => deleteOptions.push(options))),
            Effect.tap(() =>
              Effect.sync(() => {
                ownerExists = false
              }),
            ),
          ),
      }),
    ),
  )

  return {
    sessionId,
    directory,
    sourcePath,
    visualizations,
    seenNotes,
    markOwnerDeleted: () => {
      ownerExists = false
    },
    deleteOptions,
    deleteFromHost: dispatchHostBackedSessionGuiOperation('sessions:delete', [sessionId]).pipe(
      Effect.provide(layer),
    ),
    deleteForProjectRemoval: dispatchHostBackedSessionGuiOperation('sessions:delete', [
      sessionId,
      { removingProject: true },
    ]).pipe(Effect.provide(layer)),
    prepareOwner: prepareInlineVisualizationSourceOwner(sessionId).pipe(Effect.provide(layer)),
  }
}

it('removes visualization files through the actual Host Session deletion command', async () => {
  const { deleteFromHost, directory, seenNotes, sessionId } = await prepareDeletion()

  await Effect.runPromise(deleteFromHost)

  await expect(fs.stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readdir(path.dirname(directory))).toEqual([])
  expect(await Effect.runPromise(seenNotes.read(sessionId))).toBeUndefined()
})

it("tells the Session's deletion that its project is being removed", async () => {
  const { deleteForProjectRemoval, deleteFromHost, deleteOptions } = await prepareDeletion()

  await Effect.runPromise(deleteForProjectRemoval)
  await Effect.runPromise(deleteFromHost)

  // A discovered Pi file then stays listable for when the folder is added back (ADR 0051).
  expect(deleteOptions).toEqual([{ removingProject: true }, {}])
})

it('restores staged visualization files when Host persistence rejects deletion', async () => {
  const started = Promise.withResolvers<void>()
  const failDeletion = Promise.withResolvers<void>()
  const fixture = await prepareDeletion(
    Effect.tryPromise({
      try: async () => {
        started.resolve()
        await failDeletion.promise
        throw new Error('Deletion refused')
      },
      catch: (cause) => new SessionProjectionRepositoryError({ operation: 'delete', cause }),
    }),
  )
  const deleting = Effect.runPromiseExit(fixture.deleteFromHost)
  await started.promise
  await expect(fs.stat(fixture.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(hasAnyActiveRun(fixture.sessionId)).toBe(true)
  failDeletion.resolve()

  expect((await deleting)._tag).toBe('Failure')
  expect(await fs.readFile(fixture.sourcePath, 'utf8')).toBe('<main>Session data</main>')
  expect(await Effect.runPromise(fixture.seenNotes.read(fixture.sessionId))).toBeDefined()
  expect(await fs.readdir(path.dirname(fixture.directory))).toEqual([String(fixture.sessionId)])
  expect(hasAnyActiveRun(fixture.sessionId)).toBe(false)
})

it('waits for an interrupted Pi writer before staging files for deletion', async () => {
  const fixture = await prepareDeletion()
  const run = reserveActiveSessionRun(fixture.sessionId, 'active-run')
  try {
    const deleting = Effect.runPromise(fixture.deleteFromHost)
    await vi.waitFor(() => expect(run.controller.signal.aborted).toBe(true))
    expect(await fs.readFile(fixture.sourcePath, 'utf8')).toBe('<main>Session data</main>')
    expect(await fs.readdir(path.dirname(fixture.directory))).toEqual([String(fixture.sessionId)])
    run.release()
    await deleting
    await expect(fs.stat(fixture.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    run.release()
  }
})

it('does not recreate storage when source preparation waits behind a successful deletion', async () => {
  const started = Promise.withResolvers<void>()
  const finishDeletion = Promise.withResolvers<void>()
  const fixture = await prepareDeletion(
    Effect.promise(async () => {
      started.resolve()
      await finishDeletion.promise
      return NOTHING_KEPT
    }),
  )
  const deleting = Effect.runPromise(fixture.deleteFromHost)
  await started.promise
  const preparing = Effect.runPromise(fixture.prepareOwner)
  finishDeletion.resolve()

  await deleting
  expect(await preparing).toBeNull()
  await expect(fs.stat(fixture.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readdir(path.dirname(fixture.directory))).toEqual([])
})

it('retains deletion ownership until persistence and cleanup finish after caller cancellation', async () => {
  const started = Promise.withResolvers<void>()
  const finishDeletion = Promise.withResolvers<void>()
  const fixture = await prepareDeletion(
    Effect.promise(async () => {
      started.resolve()
      await finishDeletion.promise
      return NOTHING_KEPT
    }),
  )
  const controller = new AbortController()
  const publish = vi.fn()
  const releasePublisher = installSessionHostEventPublisher(publish)
  const deleting = Effect.runPromiseExit(fixture.deleteFromHost, { signal: controller.signal })
  await started.promise
  controller.abort()

  expect(() => reserveActiveSessionRun(fixture.sessionId, 'too-early')).toThrow()
  await expect(fs.stat(fixture.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  finishDeletion.resolve()
  await deleting
  releasePublisher()

  expect(hasAnyActiveRun(fixture.sessionId)).toBe(false)
  expect(await fs.readdir(path.dirname(fixture.directory))).toEqual([])
  expect(publish).toHaveBeenCalledWith({
    kind: 'session-list-changed',
    sessionId: fixture.sessionId,
    change: 'deleted',
  })
})

it('keeps files deleted and invalidates other clients when cleanup fails after the owner commit', async () => {
  const committed = Promise.withResolvers<void>()
  const failCleanup = Promise.withResolvers<void>()
  const failure = new SessionProjectionRepositoryError({
    operation: 'delete',
    cause: new Error('Git cleanup failed'),
  })
  const fixture = await prepareDeletion(
    Effect.promise(async () => {
      committed.resolve()
      await failCleanup.promise
    }).pipe(Effect.andThen(Effect.fail(failure))),
    ['queen'],
  )
  const publish = vi.fn()
  const releasePublisher = installSessionHostEventPublisher(publish)
  const deleting = Effect.runPromise(fixture.deleteFromHost.pipe(Effect.flip))
  await committed.promise
  fixture.markOwnerDeleted()
  failCleanup.resolve()
  try {
    expect(await deleting).toBe(failure)
    await expect(fs.stat(fixture.directory)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readdir(path.dirname(fixture.directory))).toEqual([])
    // Its ancestors, read before the delete, are refreshed on this path too.
    expect(publish.mock.calls.map(([payload]) => payload)).toEqual([
      { kind: 'session-list-changed', sessionId: fixture.sessionId, change: 'deleted' },
      { kind: 'session-list-changed', sessionId: 'queen', change: 'updated', catalogOnly: true },
    ])
  } finally {
    releasePublisher()
  }
})

// A Queen's line names the Workers it reports (ADR 0051, amended 2026-12-22).
it.each([
  { ancestors: ['planner', 'queen'], refreshed: ['planner', 'queen'] },
  // An unreadable ancestry costs the refresh, never the deletion.
  { ancestors: new Error('lineage unreadable'), refreshed: [] },
])("refreshes a deleted Worker's ancestors, read before its lineage went", async (input) => {
  const fixture = await prepareDeletion(undefined, input.ancestors)
  const publish = vi.fn()
  const releasePublisher = installSessionHostEventPublisher(publish)
  try {
    await Effect.runPromise(fixture.deleteFromHost)
  } finally {
    releasePublisher()
  }

  expect(publish.mock.calls.map(([payload]) => payload)).toEqual([
    { kind: 'session-list-changed', sessionId: fixture.sessionId, change: 'deleted' },
    ...input.refreshed.map((sessionId) => ({
      kind: 'session-list-changed',
      sessionId,
      change: 'updated',
      catalogOnly: true,
    })),
  ])
})
