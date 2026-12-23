/**
 * The Waggle Mode page sends its pair (preset) calls to the Session Host (ADR 0079). The page's
 * real arguments, including a new pair's empty id and a Chat's null project, go through
 * `dispatchHostUiRequest`, so a Host argument schema stricter than the page fails here.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { realProject } from '../../../main/application/__tests__/host-ui-config-dispatch.test-support'

vi.mock('@/shared/lib/ipc', async (importOriginal) => {
  const { hostConfigApi } = await import('./host-config-api.test-support')
  return { ...(await importOriginal<object>()), api: hostConfigApi() }
})

import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { useWagglePairs } from '@/features/settings/hooks/useWagglePairs'
import { withAgent } from '@/features/settings/lib/waggle-pairs'
import { hostConfigCalls } from './host-config-api.test-support'

function setProjectPath(projectPath: string | null) {
  const initial = usePreferencesStore.getInitialState()
  usePreferencesStore.setState({ ...initial, settings: { ...initial.settings, projectPath } })
}

function renderWagglePairs() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
  return renderHook(() => useWagglePairs(), { wrapper })
}

function callsTo(channel: string) {
  return hostConfigCalls.filter((call) => call.channel === channel)
}

describe.each([
  ['a Chat', async () => null],
  ['a project', async () => realProject('renderer-waggle-')],
])(
  'Waggle pairs for %s, sent by the Waggle Mode page to the Session Host',
  (_label, projectPathFor) => {
    beforeEach(() => {
      hostConfigCalls.length = 0
    })

    it('lists, creates, edits and deletes a custom pair', async () => {
      const projectPath = await projectPathFor()
      setProjectPath(projectPath)
      const { result } = renderWagglePairs()
      await waitFor(() => expect(result.current.pairs.length).toBeGreaterThan(0))
      expect(callsTo('waggle-presets:list')[0]?.args).toEqual([projectPath])

      // New pair sends a config with an empty id; the Host names the pair.
      await act(() => result.current.createPair())
      expect(result.current.error).toBeNull()
      expect(callsTo('waggle-presets:save')[0]?.args[0]).toMatchObject({ id: '', createdAt: 0 })
      await waitFor(() => expect(result.current.selected?.isBuiltIn).toBe(false))
      const created = result.current.selected?.id
      expect(created).toEqual(expect.any(String))
      expect(created).not.toBe('')

      // An edit sends the stored pair back with its id, as it is made.
      act(() =>
        result.current.edit(
          (pair) => ({ ...pair, config: withAgent(pair.config, 0, { label: 'Lead' }) }),
          { immediate: true },
        ),
      )
      await waitFor(() => expect(callsTo('waggle-presets:save')).toHaveLength(2))
      expect(callsTo('waggle-presets:save')[1]?.args[0]).toMatchObject({ id: created })
      expect(result.current.error).toBeNull()

      await act(() => result.current.deleteSelected())
      expect(result.current.error).toBeNull()
      expect(callsTo('waggle-presets:delete')[0]?.args).toEqual([created, projectPath])
      await waitFor(() =>
        expect(result.current.pairs.map((pair) => pair.id)).not.toContain(created),
      )
    })

    it('duplicates a built-in pair as a custom one', async () => {
      const projectPath = await projectPathFor()
      setProjectPath(projectPath)
      const { result } = renderWagglePairs()
      await waitFor(() => expect(result.current.pairs.length).toBeGreaterThan(0))
      expect(result.current.selected?.isBuiltIn).toBe(true)

      await act(() => result.current.duplicateSelected())

      expect(result.current.error).toBeNull()
      expect(callsTo('waggle-presets:save')[0]?.args[0]).toMatchObject({
        id: '',
        isBuiltIn: false,
        createdAt: 0,
      })
    })
  },
)
