import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  createCommand,
  memberIdAt,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

describe("Parallel Waggle's member read caches (ADR 0100)", () => {
  it('forgets the reads of a member that left the group, and of a group that ended', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, ctx }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const { id } = created.group
        const ids = created.createdMemberIds
        const first = memberIdAt(ids, 0)
        yield* parts.service.listGroups()
        for (const cache of [ctx.caches.diffs, ctx.caches.replies, ctx.caches.costs]) {
          expect([...cache.keys()].toSorted()).toEqual([...ids].toSorted())
        }

        yield* parts.service.detachMember({ groupId: id, memberId: first })
        for (const cache of [ctx.caches.diffs, ctx.caches.replies, ctx.caches.costs]) {
          expect(cache.has(first)).toBe(false)
          expect(cache.size).toBe(2)
        }

        yield* parts.service.archiveGroup({ groupId: id })
        for (const cache of [ctx.caches.diffs, ctx.caches.replies, ctx.caches.costs]) {
          expect(cache.size).toBe(0)
        }
        expect(ctx.caches.members.size).toBe(0)
        expect(ctx.caches.published.size).toBe(0)
      }),
    )
  })

  it("forgets a member's reads once its row is gone, as when its Session is deleted", async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, ctx, sql }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        const gone = memberIdAt(created.status === 'applied' ? created.createdMemberIds : [], 0)
        expect(ctx.caches.diffs.has(gone)).toBe(true)

        yield* sql`DELETE FROM parallel_waggle_members WHERE id = ${gone}`
        yield* parts.maintenance.sweep()

        expect(ctx.caches.diffs.has(gone)).toBe(false)
        expect(ctx.caches.replies.has(gone)).toBe(false)
        expect(ctx.caches.costs.has(gone)).toBe(false)
        expect(ctx.caches.diffs.size).toBe(2)
      }),
    )
  })
})
