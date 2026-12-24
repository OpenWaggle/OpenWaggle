import { LineupId, SupportedModelId } from '@shared/types/brand'
import type { Lineup } from '@shared/types/parallel-waggle'
import { type QueryClient, QueryObserver } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  getDefaultLineups: vi.fn(),
  setDefaultLineup: vi.fn(),
  saveLineup: vi.fn(),
  deleteLineup: vi.fn(),
  listLineups: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: mocks }))

import { defaultLineupsQueryOptions, useSetDefaultLineupMutation } from '../default-lineups'
import { useDeleteLineupMutation, useSaveLineupMutation } from '../parallel-waggle'

const PROJECT = '/work/project'
const ID = LineupId('team')
const SAVED: Lineup = {
  id: ID,
  name: 'Team',
  models: [
    { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts: 1 },
  ],
  createdAt: 1,
  updatedAt: 1,
}

/** Mounts a read of the default Lineups for the person and for a project, as the page and the picker do. */
function observe(client: QueryClient) {
  const observers = [null, PROJECT].map((path) =>
    new QueryObserver(client, defaultLineupsQueryOptions(path)).subscribe(() => undefined),
  )
  return () => {
    for (const unsubscribe of observers) unsubscribe()
  }
}

describe('the default Lineups read follows every change that can move the default', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
    mocks.getDefaultLineups.mockResolvedValue({ effective: null, ownId: null, projectId: null })
    mocks.setDefaultLineup.mockResolvedValue(undefined)
    mocks.saveLineup.mockResolvedValue(SAVED)
    mocks.deleteLineup.mockResolvedValue(undefined)
    mocks.listLineups.mockResolvedValue([SAVED])
  })

  async function mountedReads() {
    const hook = renderHookWithQueryClient(() => ({
      save: useSaveLineupMutation(PROJECT),
      remove: useDeleteLineupMutation(PROJECT),
      setDefault: useSetDefaultLineupMutation(),
    }))
    const stop = observe(hook.client)
    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(2))
    return { hook, stop }
  }

  it('reads it again for each scope after a Lineup is saved', async () => {
    const { hook, stop } = await mountedReads()

    await act(() => hook.result.current.save.mutateAsync({ name: 'Team', models: SAVED.models }))

    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(4))
    stop()
  })

  it('reads it again for each scope after a Lineup is deleted', async () => {
    const { hook, stop } = await mountedReads()

    await act(() => hook.result.current.remove.mutateAsync(ID))

    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(4))
    stop()
  })

  it('reads it again for each scope after a default is chosen', async () => {
    const { hook, stop } = await mountedReads()

    await act(() => hook.result.current.setDefault.mutateAsync({ id: ID, projectPath: PROJECT }))

    expect(mocks.setDefaultLineup).toHaveBeenCalledWith(ID, PROJECT)
    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(4))
    stop()
  })
})
