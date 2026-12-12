import { screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ComposerToolbar } from '../ComposerToolbar'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
  }),
}))

const SMALL_ROW = '@max-[18rem]/composer-row'

function renderToolbar(editStatus?: ReactNode) {
  return renderWithQueryClient(
    <ComposerToolbar
      submission={{ onSend: vi.fn(), onCancel: vi.fn(), isLoading: true, canSend: true }}
      onToggleVoice={vi.fn()}
      voiceMode="idle"
      fileInputRef={{ current: null }}
      editStatus={editStatus}
    />,
    createRendererQueryClient(),
  )
}

// Regression: with a mouse the toolbar stayed one row at every width. At 800 x 600 and 125% with
// the sidebar open it is 298px, and the thinking level lay over the model picker and the mic.
describe('ComposerToolbar in a toolbar under 18rem', () => {
  it('gives the send controls a second row, from a container around the toolbar', () => {
    renderToolbar()
    const toolbar = screen.getByTestId('composer-toolbar')

    expect(toolbar).toHaveClass(`${SMALL_ROW}:flex-wrap`, `${SMALL_ROW}:h-auto`)
    expect(screen.getByTestId('composer-toolbar-primary-actions')).toHaveClass(
      `${SMALL_ROW}:basis-full`,
      `${SMALL_ROW}:justify-end`,
    )
    // A container query never matches the container itself, so the query's container is an
    // element around the toolbar.
    const container = toolbar.parentElement?.closest('.\\@container\\/composer-row')
    expect(container).not.toBeNull()
    expect(container?.contains(toolbar)).toBe(true)
  })

  it('leaves a queued edit bar to its own wrapping', () => {
    renderToolbar(<span>Editing</span>)

    expect(screen.getByTestId('composer-toolbar')).not.toHaveClass(`${SMALL_ROW}:flex-wrap`)
    expect(screen.getByTestId('composer-toolbar-primary-actions')).not.toHaveClass(
      `${SMALL_ROW}:basis-full`,
    )
  })
})
