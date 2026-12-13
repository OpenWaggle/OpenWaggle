import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, expect, it } from 'vitest'
import {
  commitDeletionTombstone,
  stageVisualizationSessionDeletion,
} from '../../adapters/filesystem-inline-visualization-deletion'
import { makeFilesystemInlineVisualizationService } from '../../adapters/filesystem-inline-visualization-service'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import { SessionRepository, type SessionRepositoryShape } from '../../ports/session-repository'
import { readInlineVisualizationSourceOperation } from '../inline-visualization-source-read'

let temporaryRoot = ''
afterEach(async () => {
  if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
})

// The owner check may recover an abandoned deletion; the read after it must not restore a
// folder a delete staged in between (the Host's own active deletion).
it('does not restore a deletion staged between the owner check and the read', async () => {
  temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-visualization-readonly-'))
  const sessionId = SessionId('deleting-visualization')
  const filesystem = makeFilesystemInlineVisualizationService(temporaryRoot)
  const directory = await Effect.runPromise(filesystem.prepareSession(sessionId))
  const sourcePath = path.join(directory, 'deleted-map.html')
  await fs.writeFile(sourcePath, '<main>Delete me</main>')
  const staged: { current: Awaited<ReturnType<typeof stageVisualizationSessionDeletion>> | null } =
    { current: null }
  const layer = Layer.merge(
    Layer.succeed(
      SessionRepository,
      fromPartial<SessionRepositoryShape>({
        listByIds: () => Effect.succeed([fromPartial({ id: sessionId, projectPath: null })]),
      }),
    ),
    Layer.succeed(InlineVisualizationService, {
      ...filesystem,
      readSource: (input) =>
        Effect.promise(async () => {
          staged.current = await stageVisualizationSessionDeletion(temporaryRoot, sessionId)
        }).pipe(Effect.andThen(filesystem.readSource(input))),
    }),
  )

  const result = await Effect.runPromise(
    readInlineVisualizationSourceOperation(sessionId, sourcePath).pipe(Effect.provide(layer)),
  )
  const directoryRestoredByRead = await fs.stat(directory).then(
    () => true,
    () => false,
  )
  const deletion = staged.current
  if (!deletion) throw new Error('Expected the deletion to be staged.')
  await commitDeletionTombstone(deletion.tombstone, deletion.directory, deletion.staged)

  expect(result.status).toBe('unavailable')
  expect(directoryRestoredByRead).toBe(false)
  await expect(fs.stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(fs.stat(deletion.tombstone)).rejects.toMatchObject({ code: 'ENOENT' })
})
