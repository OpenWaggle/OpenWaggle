/**
 * The Waggle Mode page sends its preset calls to the Session Host (ADR 0079). The form's real
 * arguments, including a new preset's empty id and a Chat's null project, go through
 * `dispatchHostUiRequest`, so a Host argument schema stricter than the form fails here.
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
import { useWaggleForm } from '@/features/settings/hooks/useWaggleForm'
import { hostConfigCalls } from './host-config-api.test-support'

function setProjectPath(projectPath: string | null) {
  const initial = usePreferencesStore.getInitialState()
  usePreferencesStore.setState({ ...initial, settings: { ...initial.settings, projectPath } })
}

function renderWaggleForm() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { readonly children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
  return renderHook(() => useWaggleForm(), { wrapper })
}

function callsTo(channel: string) {
  return hostConfigCalls.filter((call) => call.channel === channel)
}

describe.each([
  ['a Chat', async () => null],
  ['a project', async () => realProject('renderer-waggle-')],
])('Waggle presets for %s, sent by Settings to the Session Host', (_label, projectPathFor) => {
  beforeEach(() => {
    hostConfigCalls.length = 0
  })

  it('lists, creates, edits and deletes a custom preset', async () => {
    const projectPath = await projectPathFor()
    setProjectPath(projectPath)
    const { result } = renderWaggleForm()
    await waitFor(() => expect(result.current.presets.length).toBeGreaterThan(0))
    expect(callsTo('waggle-presets:list')[0]?.args).toEqual([projectPath])

    // New Custom Preset sends the form's config with an empty id; the Host names the preset.
    await act(() => result.current.handleNewCustom())
    expect(result.current.displayedError).toBeNull()
    expect(callsTo('waggle-presets:save')[0]?.args[0]).toMatchObject({ id: '', createdAt: 0 })
    const created = result.current.activePresetId
    expect(created).toEqual(expect.any(String))
    expect(created).not.toBe('')
    await waitFor(() =>
      expect(result.current.presets.map((preset) => preset.id)).toContain(created),
    )

    // Editing sends the stored preset back with its id.
    act(() => result.current.dispatchForm({ type: 'set-agent-label', index: 0, label: 'Lead' }))
    await act(() => result.current.handleSaveEdits())
    expect(result.current.displayedError).toBeNull()
    expect(callsTo('waggle-presets:save')[1]?.args[0]).toMatchObject({ id: created })

    await act(() => result.current.handleDeletePreset(created ?? ''))
    expect(result.current.displayedError).toBeNull()
    expect(callsTo('waggle-presets:delete')[0]?.args).toEqual([created, projectPath])
    await waitFor(() =>
      expect(result.current.presets.map((preset) => preset.id)).not.toContain(created),
    )
  })

  it('saves an edit of a built-in preset as a custom one', async () => {
    const projectPath = await projectPathFor()
    setProjectPath(projectPath)
    const { result } = renderWaggleForm()
    await waitFor(() => expect(result.current.presets.length).toBeGreaterThan(0))
    const builtIn = result.current.presets.find((preset) => preset.isBuiltIn)
    if (!builtIn) throw new Error('Expected a built-in Waggle preset.')

    act(() => result.current.loadPreset(builtIn))
    act(() => result.current.dispatchForm({ type: 'set-max-turns', maxTurns: 6 }))
    await act(() => result.current.handleSaveEdits())

    expect(result.current.displayedError).toBeNull()
    expect(callsTo('waggle-presets:save')[0]?.args[0]).toMatchObject({
      id: builtIn.id,
      isBuiltIn: true,
    })
  })
})
