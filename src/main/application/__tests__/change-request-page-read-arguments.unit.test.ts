import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestToolBackend } from '../../adapters/pi/pull-request-tools/pull-request-tool-context'
import {
  type ChangeRequestPageReadChannel,
  runChangeRequestPageRead,
} from '../change-request-page-channels'

/*
 * change-request-page-channels.ts passed the list and figure reads to `Effect.andThen` as
 * promises, so they started before the argument count was checked: a refused call still searched.
 */

const reads = vi.hoisted(() => ({ list: 0, figure: 0 }))

vi.mock('../../services/source-control/change-request-page-api', () => ({
  listChangeRequestsFromWindow: async () => {
    reads.list += 1
    return { ok: true, value: { hosts: [] } }
  },
  readReviewFigureFromWindow: async () => {
    reads.figure += 1
    return { ok: true, value: { count: 0, capped: false, hosts: [] } }
  },
  readChangeRequestFromWindow: async () => ({ ok: true, value: null }),
  writeChangeRequestFromWindow: async () => ({ ok: true, value: null }),
}))

describe("the page's reads refused for their arguments", () => {
  it('read nothing', async () => {
    const tools = fromPartial<PullRequestToolBackend>({})
    const exitOf = (channel: ChangeRequestPageReadChannel, args: readonly unknown[]) => {
      const read: Effect.Effect<unknown, unknown> = runChangeRequestPageRead(channel, args, tools)
      return Effect.exit(read)
    }
    const answers = await Effect.runPromise(
      Effect.all([
        exitOf('change-requests:list', [{}, {}, 'extra']),
        exitOf('change-requests:figure', [{}, 'extra']),
      ]),
    )

    expect(answers.map((answer) => answer._tag)).toEqual(['Failure', 'Failure'])
    expect(reads).toEqual({ list: 0, figure: 0 })
  })
})
