import type { AgentSendPayload } from '@shared/types/agent'
import { SupportedModelId } from '@shared/types/brand'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import {
  PARALLEL_DEFAULTS,
  groupSummary,
} from '../../components/__tests__/composer-waggle.test-support'
import { EMPTY_PARALLEL_WAGGLE_DRAFT } from '../../lib/parallel-waggle-draft'
import { useComposerStore } from '../../state/composer-store'
import { useParallelWaggleSend } from '../useParallelWaggleSend'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getParallelWaggleDefaults: vi.fn(),
    createParallelWaggleGroup: vi.fn(),
  }),
}))

const PAYLOAD: AgentSendPayload = { text: 'Retry uploads', attachments: [] }

beforeEach(() => {
  vi.clearAllMocks()
  useComposerStore.setState(useComposerStore.getInitialState())
  useComposerStore.getState().setParallelWaggle({
    ...EMPTY_PARALLEL_WAGGLE_DRAFT,
    models: [
      { model: SupportedModelId('anthropic/opus'), thinkingLevel: 'medium', attempts: 1 },
      { model: SupportedModelId('openai/sol'), thinkingLevel: 'medium', attempts: 1 },
    ],
  })
  vi.mocked(api.getParallelWaggleDefaults).mockResolvedValue(PARALLEL_DEFAULTS)
})

afterEach(() => {
  vi.restoreAllMocks()
})

// `useComposerSubmission` renders without a Router, so the hooks under it must not need one: the
// Router's own hooks warn, and fail, there (.agents/memory/composer.md).
describe('useParallelWaggleSend without a Router', () => {
  it('opens the started group through the caller and never asks for a Router', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'applied',
      group: groupSummary(),
      createdMemberIds: [],
    })
    const openGroup = vi.fn()
    const { result } = renderHook(() => useParallelWaggleSend({ projectPath: '/repo', openGroup }))

    const open = await result.current(PAYLOAD, 'key-1')
    expect(open).not.toBeNull()
    expect(openGroup).not.toHaveBeenCalled()
    open?.()

    await waitFor(() => expect(openGroup).toHaveBeenCalledWith('group-1'))
    expect(warn).not.toHaveBeenCalled()
  })

  it('resolves to nothing to open when the Host refuses', async () => {
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'refused',
      code: 'not-implemented',
      message: 'Not yet.',
    })
    const onToast = vi.fn()
    const openGroup = vi.fn()
    const { result } = renderHook(() =>
      useParallelWaggleSend({ projectPath: '/repo', onToast, openGroup }),
    )

    expect(await result.current(PAYLOAD, 'key-2')).toBeNull()
    expect(onToast).toHaveBeenCalledWith('Not yet.')
    expect(openGroup).not.toHaveBeenCalled()
  })
})
