import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionResourceCatalog } from '../useSessionResources'
import { RESOURCE } from './session-resource-hook.test-fixtures'

const listPage = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { listSessionResourcePage: listPage } }))

const LINKED_REQUEST = {
  ...RESOURCE,
  id: 'linked-pr',
  kind: 'change-request' as const,
  isSource: false,
  isOutput: true,
  locator: 'https://github.com/acme/app/pull/7',
}

function catalogPage() {
  return { resources: [LINKED_REQUEST], total: 1, nextCursor: null, orderRevision: 'one' }
}

function renderCatalog(sessionId: string, branchId: string, pathNodeIds: readonly string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(
    (props: { sessionId: string; branchId: string; pathNodeIds: readonly string[] }) =>
      useSessionResourceCatalog(props.sessionId, 'change-requests', {
        activeBranchId: props.branchId,
        pathNodeIds: props.pathNodeIds,
      }),
    { initialProps: { sessionId, branchId, pathNodeIds }, wrapper },
  )
}

/**
 * The Session Summary reads its catalogs for the active path, and every message of a turn adds a
 * node to it. Each new path was a new query with no data, so the linked PR/MR, Sources and Outputs
 * disappeared until the Host answered, on every turn.
 */
describe('Session resource catalog across a growing path', () => {
  beforeEach(() => {
    listPage.mockReset()
  })

  it('keeps the resources on screen while the longer path is read', async () => {
    listPage.mockResolvedValue(catalogPage())
    const view = renderCatalog('session', 'main', ['n1'])
    await waitFor(() => expect(view.result.current.resources).toEqual([LINKED_REQUEST]))
    listPage.mockReturnValue(new Promise(() => {}))

    view.rerender({ sessionId: 'session', branchId: 'main', pathNodeIds: ['n1', 'n2'] })

    expect(view.result.current.resources).toEqual([LINKED_REQUEST])
    expect(view.result.current.total).toBe(1)
    await waitFor(() => expect(listPage).toHaveBeenCalledTimes(2))
    expect(view.result.current.resources).toEqual([LINKED_REQUEST])
  })

  it('never shows one branch or Session’s resources for another', async () => {
    listPage.mockResolvedValue(catalogPage())
    const view = renderCatalog('session', 'main', ['n1'])
    await waitFor(() => expect(view.result.current.resources).toEqual([LINKED_REQUEST]))
    listPage.mockReturnValue(new Promise(() => {}))

    view.rerender({ sessionId: 'session', branchId: 'other', pathNodeIds: ['n1', 'x1'] })
    expect(view.result.current.resources).toEqual([])

    view.rerender({ sessionId: 'elsewhere', branchId: 'main', pathNodeIds: ['n1'] })
    expect(view.result.current.resources).toEqual([])
  })
})
