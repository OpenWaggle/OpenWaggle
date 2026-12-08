import type { UIMessage } from '@shared/types/chat-ui'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'

const ipc = vi.hoisted(() => ({ copyRichTextToClipboard: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

// An update swapped the hashed chunks under the running renderer.
vi.mock('../transcript-selection-chunk-loader', () => ({
  loadTranscriptSelectionChunk: () => Promise.reject(new Error('Failed to fetch')),
}))

import { TurnReplyActions } from '../TurnReplyActions'

const REPLY: UIMessage = {
  id: 'assistant-1',
  role: 'assistant',
  parts: [{ type: 'text', content: '**Gate:** pass' }],
  createdAt: new Date('2026-12-07T08:41:12.000Z'),
}

describe('Copy response as text', () => {
  it('says so when its serializer cannot load', async () => {
    render(<TurnReplyActions message={REPLY} actions={{}} latest running={false} />)

    await userEvent.click(screen.getByRole('button', { name: 'Copy response as text' }))

    await waitFor(() =>
      expect(useUIStore.getState().toastData).toMatchObject({
        message: 'The response could not be copied.',
        variant: 'error',
      }),
    )
    expect(ipc.copyRichTextToClipboard).not.toHaveBeenCalled()
  })
})
