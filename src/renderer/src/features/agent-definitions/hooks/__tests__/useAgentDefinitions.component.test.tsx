import type { AgentDefinitionDisplayItem } from '@shared/types/agent-definition'
import { fromPartial } from '@total-typescript/shoehorn'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/queries/query-keys'
import { useUIStore } from '@/shell/ui-store'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useAgentDefinitions } from '../useAgentDefinitions'

const { listMock, previewMock, toggleMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  previewMock: vi.fn(),
  toggleMock: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listAgentDefinitionDisplay: listMock,
    getAgentDefinitionPreview: previewMock,
    setAgentDefinitionEnabled: toggleMock,
  },
}))

const REVIEWER = fromPartial<AgentDefinitionDisplayItem>({ name: 'reviewer', enabled: true })

describe('useAgentDefinitions', () => {
  beforeEach(() => {
    listMock.mockReset()
    previewMock.mockReset()
    toggleMock.mockReset()
  })

  it('settles an in-flight toggle against the project where it began', async () => {
    listMock.mockResolvedValue([])
    let settleToggle: () => void = () => {
      throw new Error('Toggle did not start')
    }
    toggleMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settleToggle = () => resolve()
        }),
    )

    const { client, result, rerender } = renderHookWithQueryClient(
      ({ projectPath }: { projectPath: string }) => useAgentDefinitions(projectPath),
      { initialProps: { projectPath: '/tmp/alpha' } },
    )
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await waitFor(() => expect(listMock).toHaveBeenCalledWith('/tmp/alpha'))

    act(() => result.current.toggleAgent('reviewer', false))
    await waitFor(() => expect(toggleMock).toHaveBeenCalledWith('/tmp/alpha', 'reviewer', false))

    rerender({ projectPath: '/tmp/beta' })
    await waitFor(() => expect(listMock).toHaveBeenCalledWith('/tmp/beta'))
    act(() => settleToggle())

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith(
        {
          queryKey: queryKeys.agentDefinitions('/tmp/alpha'),
          exact: true,
        },
        { throwOnError: true },
      ),
    )
    expect(invalidate).not.toHaveBeenCalledWith(
      {
        queryKey: queryKeys.agentDefinitions('/tmp/beta'),
        exact: true,
      },
      { throwOnError: true },
    )
  })

  it('moves the switch at the click and keeps it there while the Host answers', async () => {
    listMock.mockResolvedValue([REVIEWER])
    previewMock.mockResolvedValue({ markdown: '' })
    let answer: () => void = () => undefined
    toggleMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )
    const { result } = renderHookWithQueryClient(() => useAgentDefinitions('/tmp/alpha'))
    await waitFor(() => expect(result.current.items[0]?.enabled).toBe(true))

    act(() => result.current.toggleAgent('reviewer', false))
    expect(result.current.items[0]?.enabled).toBe(false)

    listMock.mockResolvedValue([{ ...REVIEWER, enabled: false }])
    act(() => answer())
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2))
    expect(result.current.items[0]?.enabled).toBe(false)
  })

  it('puts a refused switch back, with the reason inline and in a toast', async () => {
    listMock.mockResolvedValue([REVIEWER])
    previewMock.mockResolvedValue({ markdown: '' })
    let refuse: () => void = () => undefined
    toggleMock.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          refuse = () => reject(new Error('Settings file is read-only'))
        }),
    )
    const { result } = renderHookWithQueryClient(() => useAgentDefinitions('/tmp/alpha'))
    await waitFor(() => expect(result.current.items[0]?.enabled).toBe(true))

    act(() => result.current.toggleAgent('reviewer', false))
    expect(result.current.items[0]?.enabled).toBe(false)

    act(() => refuse())
    await waitFor(() => expect(result.current.items[0]?.enabled).toBe(true))
    expect(result.current.error).toEqual(new Error('Settings file is read-only'))
    expect(useUIStore.getState().toastData).toEqual({
      message: 'Could not turn off reviewer: Settings file is read-only',
      variant: 'error',
    })
  })
})
