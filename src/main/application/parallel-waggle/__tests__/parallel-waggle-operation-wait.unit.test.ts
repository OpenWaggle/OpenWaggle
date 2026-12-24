/**
 * A `wait` is a loop in the Host, and a `read` returns replies through MCP: the loop ends with the
 * connection that asked for it, and the replies of a big group are cut to a share of a total.
 */
import { PARALLEL_WAGGLE_READ_TOTAL_MAX_LENGTH } from '@shared/constants/parallel-waggle'
import { SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { Calls, GROUP_ID, runOperation, summary } from './parallel-waggle-operations.test-support'
import {
  createCommand,
  temporaryRoot,
  withGroupService,
  World,
} from './parallel-waggle.test-support'

const root = temporaryRoot()

describe('Parallel Waggle wait and the connection that asked for it', () => {
  it('stops looking at the group once its client disconnects, long before its timeout', async () => {
    const calls = new Calls()
    calls.inspections = [{ group: summary(['running', 'done']), settled: false }]
    const controller = new AbortController()
    const started = Date.now()
    const waiting = runOperation(
      calls,
      { operation: 'wait', groupId: GROUP_ID, timeoutMs: 600_000 },
      undefined,
      controller.signal,
    )
    setTimeout(() => controller.abort(new Error('Local Session client disconnected.')), 50)
    const response = await waiting
    expect(response.outcome).toMatchObject({ effect: 'group', settled: false, timedOut: false })
    // The poll is 2 s: an abort-blind loop would sleep it out and look again.
    expect(Date.now() - started).toBeLessThan(1500)
    const looks = calls.inspected
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(calls.inspected).toBe(looks)
  })

  it('looks once, and returns, when its client is already gone', async () => {
    const calls = new Calls()
    calls.inspections = [{ group: summary(['running', 'done']), settled: false }]
    const controller = new AbortController()
    controller.abort(new Error('gone'))
    await runOperation(
      calls,
      { operation: 'wait', groupId: GROUP_ID, timeoutMs: 600_000 },
      undefined,
      controller.signal,
    )
    expect(calls.inspected).toBe(1)
  })
})

describe('Parallel Waggle read of a group with many members', () => {
  const LONG = 'x'.repeat(60_000)

  it('cuts each reply to an equal share of the total, and says it did', async () => {
    const world = new World()
    for (let index = 1; index <= 16; index += 1) world.replies.set(`session-${String(index)}`, LONG)
    const replies = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(
          createCommand({
            models: [
              {
                model: SupportedModelId('anthropic/claude-sonnet-5-5'),
                thinkingLevel: 'low',
                attempts: 4,
              },
              { model: SupportedModelId('openai/gpt-5.4'), thinkingLevel: 'low', attempts: 4 },
              {
                model: SupportedModelId('anthropic/claude-opus-5'),
                thinkingLevel: 'low',
                attempts: 4,
              },
              {
                model: SupportedModelId('anthropic/claude-haiku-5-5'),
                thinkingLevel: 'low',
                attempts: 4,
              },
            ],
          }),
        )
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        return yield* parts.service.readReplies(created.group)
      }),
    )
    expect(replies).toHaveLength(16)
    const total = replies.reduce((sum, entry) => sum + (entry.reply?.length ?? 0), 0)
    expect(total).toBeLessThanOrEqual(PARALLEL_WAGGLE_READ_TOTAL_MAX_LENGTH)
    expect(replies.every((entry) => entry.truncated)).toBe(true)
  })

  it('keeps the per-reply limit for a small group', async () => {
    const world = new World()
    world.replies.set('session-1', LONG)
    const replies = await withGroupService(root, world, ({ parts }) =>
      Effect.gen(function* () {
        const created = yield* parts.service.createGroup(createCommand())
        if (created.status !== 'applied' || created.group === null) throw new Error('no group')
        return yield* parts.service.readReplies(created.group)
      }),
    )
    expect(replies[0]?.reply?.length).toBe(20_000)
    expect(replies[0]?.truncated).toBe(true)
  })
})
