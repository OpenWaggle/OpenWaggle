import { SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionRemovalStore, useSessionStore } from '@/features/sessions/state'
import { useUIStore } from '@/shell/ui-store'
import { useArchivingGroupsStore } from '../state/archiving-groups-store'
import { attempt, createGroup, GEMINI, OPUS } from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { renderOverview, resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

const GONE = 'This Parallel Waggle is no longer a group.'

const card = (name: string) =>
  screen
    .queryAllByRole('article')
    .find((candidate) => within(candidate).queryByText(name) !== null) ?? null

/** What the Host lists, which its reads return and its answers change. */
let hostGroups: ParallelWaggleGroupSummary[] = []

async function renderHostGroup() {
  const group = createGroup()
  const view = await renderOverview(group)
  hostGroups = [group]
  apiMocks.listParallelWaggleGroups.mockImplementation(async () => hostGroups)
  return view
}

async function settled() {
  await waitFor(() => {
    expect(useArchivingGroupsStore.getState().archiving.size).toBe(0)
    expect(useSessionRemovalStore.getState().removals.size).toBe(0)
  })
}

beforeEach(() => {
  resetOverviewEnvironment()
  useUIStore.getState().clearToast()
  useArchivingGroupsStore.setState({ archiving: new Map() })
  useSessionRemovalStore.setState({ removals: new Map(), archives: new Map(), restores: new Map() })
})

describe('archiving from the Overview before the Host answers', () => {
  it('takes the group and its Sessions away and the reader home at the click', async () => {
    const answer = Promise.withResolvers<unknown>()
    apiMocks.archiveParallelWaggleGroup.mockReturnValue(answer.promise)
    const view = await renderHostGroup()

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/'))
    expect(screen.getByText(GONE)).toBeInTheDocument()
    expect(useSessionRemovalStore.getState().archives.has('session-a1')).toBe(true)
    hostGroups = []
    answer.resolve({ status: 'applied', group: null, createdMemberIds: [] })
    await settled()
    expect(screen.getByText(GONE)).toBeInTheDocument()
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('keeps the group away when the list is read again before the Host answers', async () => {
    apiMocks.archiveParallelWaggleGroup.mockReturnValue(new Promise(() => {}))
    const view = await renderHostGroup()

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    await view.client.refetchQueries()

    expect(screen.getByText(GONE)).toBeInTheDocument()
  })

  it('brings the group back when the Host refuses, says why, and leaves the reader home', async () => {
    apiMocks.archiveParallelWaggleGroup.mockResolvedValue({
      status: 'refused',
      code: 'group-not-active',
      message: 'The group is no longer active.',
    })
    const view = await renderHostGroup()

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    await settled()
    expect(card('Opus 4')).not.toBeNull()
    expect(view.router.state.location.pathname).toBe('/')
    expect(useUIStore.getState().toastData).toMatchObject({
      message: 'The group is no longer active.',
      variant: 'error',
    })
  })

  it('keeps a refused member listed when reading it again fails', async () => {
    apiMocks.archiveSession.mockRejectedValue(new Error('Session is busy'))
    apiMocks.listSessionsByIds.mockRejectedValue(new Error('The Session Host is not running.'))
    await renderHostGroup()
    const listed = { id: SessionId('session-a3'), title: 'Gemini 3', projectPath: null }
    useSessionStore.setState({ sessions: [{ ...listed, createdAt: 1, updatedAt: 1 }] })

    fireEvent.click(screen.getByRole('button', { name: 'Archive Gemini 3' }))

    await settled()
    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([listed.id])
  })

  it('takes a member away at the click and brings back only the one the Host refuses', async () => {
    const answers = new Map([
      ['session-a2', Promise.withResolvers<void>()],
      ['session-a3', Promise.withResolvers<void>()],
    ])
    apiMocks.archiveSession.mockImplementation((id: SessionId) => answers.get(String(id))?.promise)
    await renderHostGroup()

    fireEvent.click(screen.getByRole('button', { name: 'Archive Gemini 3' }))
    expect(card('Gemini 3')).toBeNull()
    // The other cards stay live while the Host works.
    fireEvent.click(screen.getByRole('button', { name: 'Archive GPT-5' }))
    expect(card('GPT-5')).toBeNull()

    answers.get('session-a3')?.reject(new Error('Session is busy'))
    hostGroups = [createGroup({ members: [attempt('a1', OPUS, 0), attempt('a3', GEMINI, 2)] })]
    answers.get('session-a2')?.resolve()

    await settled()
    expect(card('Gemini 3')).not.toBeNull()
    expect(card('GPT-5')).toBeNull()
    expect(apiMocks.archiveSession).toHaveBeenCalledWith(SessionId('session-a2'))
    expect(useUIStore.getState().toastData?.message).toBe('Session is busy')
  })
})
