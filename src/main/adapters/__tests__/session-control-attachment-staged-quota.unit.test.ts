import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { stagedAttachmentPathForId } from '../../utils/attachment-temp-directory'
import {
  cleanupAttachmentFixtures,
  fixture,
  testLayer,
} from './session-control-attachment-test-support'

afterEach(cleanupAttachmentFixtures)

describe('Session Control disk-backed staged attachment quotas', () => {
  // Review finding: disk-backed staged `file` rows must count size_bytes against staged quotas.
  it('enforces per-owner and global staged disk quotas and cleans up rejected staged files', async () => {
    const input = await fixture()
    const clip = path.join(input.root, 'clip.mp4')
    const payload = Buffer.alloc(1024, 0x5a)
    await fs.writeFile(clip, payload)

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionControlAttachmentService
        const [first] = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: clip }],
          ownerCallerId: 'gui:local-user',
          requestId: 'staged-1',
        })
        if (!first) return yield* Effect.die('Expected first staged attachment.')

        // Idempotent retry at exact staged quota succeeds without double-counting.
        const [replay] = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: clip }],
          ownerCallerId: 'gui:local-user',
          requestId: 'staged-1',
        })

        // assertCapacity accounts for incoming staged disk bytes.
        const capacityRefusal = yield* Effect.result(
          service.assertCapacity({
            ownerCallerId: 'gui:local-user',
            additionalBytes: 0,
            additionalStagedBytes: 1,
          }),
        )

        // Second unbound staged file for the same owner exceeds per-owner staged quota.
        const ownerRefusal = yield* Effect.result(
          service.prepare({
            baseDirectory: input.root,
            entries: [{ path: clip }],
            ownerCallerId: 'gui:local-user',
            requestId: 'staged-2',
          }),
        )

        // Another caller fits under the global staged quota (2 * payload.byteLength)...
        const [secondCaller] = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: clip }],
          ownerCallerId: 'local-user:cli',
          requestId: 'staged-cli-1',
        })
        if (!secondCaller) return yield* Effect.die('Expected second caller staged attachment.')

        // ...while a third caller breaches the global staged quota.
        const globalRefusal = yield* Effect.result(
          service.prepare({
            baseDirectory: input.root,
            entries: [{ path: clip }],
            ownerCallerId: 'local-user:other',
            requestId: 'staged-other-1',
          }),
        )

        yield* service.discardUnbound({
          attachmentIds: [first.id],
          ownerCallerId: 'gui:local-user',
        })
        yield* service.discardUnbound({
          attachmentIds: [secondCaller.id],
          ownerCallerId: 'local-user:cli',
        })

        return {
          firstId: first.id,
          replayId: replay?.id,
          capacityRefusal,
          ownerRefusal,
          globalRefusal,
        }
      }).pipe(
        Effect.provide(
          testLayer(input.databasePath, {
            maxUnboundStagedBytesPerOwner: payload.byteLength,
            maxStagedBytesGlobal: payload.byteLength * 2,
          }),
        ),
      ),
    )

    expect(result.replayId).toBe(result.firstId)
    expect(result.capacityRefusal._tag).toBe('Failure')
    expect(result.ownerRefusal._tag).toBe('Failure')
    expect(result.globalRefusal._tag).toBe('Failure')
    await expect(fs.stat(stagedAttachmentPathForId(result.firstId))).rejects.toThrow()
  })
})
