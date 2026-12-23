import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { readGroup } from '../parallel-waggle-summary'
import {
  createCommand,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

/** A settled member's reads are cached under its `updatedAt`: a failed one must not be. */
describe('a failed member read (ADR 0100)', () => {
  it('is not cached as an empty diff, and is read again at the next reading', async () => {
    const world = new World()
    await withGroupService(root, world, ({ parts, ctx }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const group = yield* ctx.repository.getGroup(created.group.id)
        if (group === null) throw new Error('no record')
        // Git cannot measure the first time (null), then can.
        let reads = 0
        const flaky = {
          ...ctx,
          workspaces: {
            ...ctx.workspaces,
            diffStats: () =>
              Effect.sync(() => {
                reads += 1
                return reads <= 3 ? null : { additions: 2, deletions: 1, files: 1 }
              }),
          },
        }
        flaky.caches.diffs.clear()
        const diffsOf = (reading: Effect.Success<ReturnType<typeof readGroup>>) =>
          reading.kind === 'active' ? reading.summary.members.map((member) => member.diff) : []

        expect(diffsOf(yield* readGroup(flaky, group))).toEqual([null, null, null])
        expect(flaky.caches.diffs.size).toBe(0)

        const second = diffsOf(yield* readGroup(flaky, group))
        expect(second).toEqual([
          { additions: 2, deletions: 1, files: 1 },
          { additions: 2, deletions: 1, files: 1 },
          { additions: 2, deletions: 1, files: 1 },
        ])
        // A measured diff is kept: a third reading does not read Git again.
        yield* readGroup(flaky, group)
        expect(reads).toBe(6)
      }),
    )
  })

  it("is not cached as an empty reply or cost when the Session's read throws", async () => {
    const world = new World()
    world.replies.set('session-1', 'Done.')
    await withGroupService(root, world, ({ parts, ctx }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const group = yield* ctx.repository.getGroup(created.group.id)
        if (group === null) throw new Error('no record')
        let failing = true
        const flaky = {
          ...ctx,
          sessions: {
            ...ctx.sessions,
            lastReply: (input: Parameters<typeof ctx.sessions.lastReply>[0]) =>
              failing ? Effect.fail(new Error('busy')) : ctx.sessions.lastReply(input),
            costUsd: (input: Parameters<typeof ctx.sessions.costUsd>[0]) =>
              failing ? Effect.fail(new Error('busy')) : ctx.sessions.costUsd(input),
          },
        }
        flaky.caches.replies.clear()
        flaky.caches.costs.clear()

        yield* readGroup(flaky, group)
        expect(flaky.caches.replies.size).toBe(0)
        expect(flaky.caches.costs.size).toBe(0)

        failing = false
        const reading = yield* readGroup(flaky, group)
        const first = reading.kind === 'active' ? reading.summary.members[0] : undefined
        expect(first).toMatchObject({ replyExcerpt: 'Done.', costUsd: 0.25 })
      }),
    )
  })

  it('measures no diff while its worktree is still being made, and one once it is ready', async () => {
    const world = new World()
    // Git would answer a half-checked-out folder as every file deleted (+0 −1487098).
    world.diffs.set('/worktrees/session-1', { additions: 0, deletions: 1_487_098, files: 12_184 })
    world.facts.set('session-1', { worktreeReady: false, run: 'none', startedAt: null })
    await withGroupService(root, world, ({ parts, ctx }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        const group = yield* ctx.repository.getGroup(created.group.id)
        if (group === null) throw new Error('no record')
        ctx.caches.diffs.clear()
        const measured: string[] = []
        const watched = {
          ...ctx,
          workspaces: {
            ...ctx.workspaces,
            diffStats: (input: Parameters<typeof ctx.workspaces.diffStats>[0]) => {
              measured.push(input.workingPath)
              return ctx.workspaces.diffStats(input)
            },
          },
        }
        const firstDiff = (reading: Effect.Success<ReturnType<typeof readGroup>>) =>
          reading.kind === 'active' ? reading.summary.members[0]?.diff : undefined

        expect(firstDiff(yield* readGroup(watched, group))).toBeNull()
        expect(measured).not.toContain('/worktrees/session-1')
        const first = (yield* ctx.repository.listMembers(group.id))[0]
        if (first === undefined) throw new Error('no member')
        expect(ctx.caches.diffs.has(first.id)).toBe(false)

        world.facts.set('session-1', { worktreeReady: true, run: 'none', startedAt: null })
        expect(firstDiff(yield* readGroup(watched, group))).toEqual({
          additions: 0,
          deletions: 1_487_098,
          files: 12_184,
        })
        expect(measured).toContain('/worktrees/session-1')
      }),
    )
  })
})
