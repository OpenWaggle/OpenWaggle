import type { ParallelWaggleGroupEvent } from '@shared/types/parallel-waggle'
import type {
  SessionHostEventEnvelope,
  SessionHostEventPayload,
} from '@shared/types/session-host-event'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/queries/query-keys'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { attempt, createGroup, GPT, OPUS } from './parallel-waggle-groups.test-support'

const mocks = vi.hoisted(() => ({
  listParallelWaggleGroups: vi.fn(),
  listHeldParallelWaggleSessions: vi.fn(),
  onSessionHostEvent: vi.fn(),
  onSessionHostResyncRequired: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: mocks }))

import { useQuery } from '@tanstack/react-query'
import {
  parallelWaggleGroupsQueryOptions,
  parallelWaggleHeldSessionsQueryOptions,
} from '@/queries/parallel-waggle-groups'
import { useParallelWaggleGroupSync } from '../hooks/useParallelWaggleGroupSync'

const GROUP = createGroup({ members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] })
const GROUP_SESSIONS = GROUP.members.map((member) => member.sessionId)

let deliverEvent: (event: SessionHostEventEnvelope) => void = () => undefined
let deliverResync: () => void = () => undefined

function envelope(payload: SessionHostEventPayload) {
  return { cursor: { hostInstanceId: 'host', sequence: 1 }, timestamp: 1, payload }
}

function groupEvent(event: ParallelWaggleGroupEvent) {
  return envelope({ kind: 'parallel-waggle-group-changed', event })
}

function mount() {
  return renderHookWithQueryClient(() => {
    useParallelWaggleGroupSync()
    // What the sidebar and the message action keep mounted.
    useQuery(parallelWaggleGroupsQueryOptions)
    useQuery(parallelWaggleHeldSessionsQueryOptions)
  })
}

describe('useParallelWaggleGroupSync and the held Sessions', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
    mocks.listParallelWaggleGroups.mockResolvedValue([])
    mocks.listHeldParallelWaggleSessions.mockResolvedValue([])
    mocks.onSessionHostEvent.mockImplementation((listener: typeof deliverEvent) => {
      deliverEvent = listener
      return () => undefined
    })
    mocks.onSessionHostResyncRequired.mockImplementation((listener: () => void) => {
      deliverResync = listener
      return () => undefined
    })
  })

  it('reads the held Sessions again when a group is upserted with a Session they lack', async () => {
    mount()
    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))

    act(() => deliverEvent(groupEvent({ type: 'upserted', group: GROUP })))

    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(2))
  })

  it('does not read them again for an upserted group whose Sessions they hold', async () => {
    mocks.listHeldParallelWaggleSessions.mockResolvedValue(GROUP_SESSIONS)
    const { client } = mount()
    await waitFor(() =>
      expect(client.getQueryData(queryKeys.parallelWaggleHeldSessions)).toEqual(GROUP_SESSIONS),
    )

    act(() => deliverEvent(groupEvent({ type: 'upserted', group: GROUP })))
    await waitFor(() =>
      expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([GROUP]),
    )

    expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1)
  })

  it('reads the held Sessions again when a group is removed', async () => {
    mocks.listHeldParallelWaggleSessions.mockResolvedValue(GROUP_SESSIONS)
    mount()
    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))

    act(() => deliverEvent(groupEvent({ type: 'removed', groupId: GROUP.id, reason: 'archived' })))

    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(2))
  })

  it('reads the groups and the held Sessions again on a resync', async () => {
    mount()
    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mocks.listParallelWaggleGroups).toHaveBeenCalledTimes(1))

    act(() => deliverResync())

    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(mocks.listParallelWaggleGroups).toHaveBeenCalledTimes(2))
  })

  it('ignores an event of another kind', async () => {
    mount()
    await waitFor(() => expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1))

    act(() =>
      deliverEvent(
        envelope({
          kind: 'session-state-changed',
          sessionId: 'x',
          stateRevision: 1,
          operation: 'o',
        }),
      ),
    )

    expect(mocks.listHeldParallelWaggleSessions).toHaveBeenCalledTimes(1)
  })
})
