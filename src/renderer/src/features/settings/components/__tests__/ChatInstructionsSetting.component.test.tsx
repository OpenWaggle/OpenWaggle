import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

import { usePreferencesStore } from '../../state/preferences-store'
import { ChatInstructionsSetting } from '../sections/ChatInstructionsSetting'

function chatInstructionsBox() {
  return screen.getByRole('textbox', { name: 'Chat instructions' })
}

describe('ChatInstructionsSetting', () => {
  beforeEach(() => {
    ipc.updateSettings.mockReset().mockResolvedValue({ ok: true })
    ipc.getSettings.mockReset().mockResolvedValue(DEFAULT_SETTINGS)
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, chatInstructions: 'Answer in Portuguese.' },
    })
  })

  it('shows the saved Chat instructions in a group titled Chats', () => {
    render(<ChatInstructionsSetting />)

    expect(screen.getByRole('heading', { name: 'Chats' })).toBeInTheDocument()
    expect(chatInstructionsBox()).toHaveValue('Answer in Portuguese.')
  })

  it('saves what the user wrote when the box loses focus', async () => {
    render(<ChatInstructionsSetting />)

    fireEvent.change(chatInstructionsBox(), {
      target: { value: 'Answer in Portuguese.\nI am not a developer.' },
    })
    fireEvent.blur(chatInstructionsBox())

    await waitFor(() =>
      expect(ipc.updateSettings).toHaveBeenCalledWith({
        chatInstructions: 'Answer in Portuguese.\nI am not a developer.',
      }),
    )
    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.chatInstructions).toBe(
        'Answer in Portuguese.\nI am not a developer.',
      ),
    )
  })

  it('saves an edit made while the one before is still saving', async () => {
    let finishFirstSave = () => {}
    ipc.updateSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirstSave = () => resolve({ ok: true })
        }),
    )
    render(<ChatInstructionsSetting />)

    fireEvent.change(chatInstructionsBox(), { target: { value: 'Answer in Spanish.' } })
    fireEvent.blur(chatInstructionsBox())
    fireEvent.change(chatInstructionsBox(), { target: { value: 'Answer in French.' } })
    fireEvent.blur(chatInstructionsBox())
    finishFirstSave()

    await waitFor(() =>
      expect(ipc.updateSettings).toHaveBeenLastCalledWith({
        chatInstructions: 'Answer in French.',
      }),
    )
  })

  it('saves what the user typed when the view closes while the box still has focus', async () => {
    const view = render(<ChatInstructionsSetting />)

    await userEvent.type(chatInstructionsBox(), ' Keep it short.')
    expect(chatInstructionsBox()).toHaveFocus()
    view.unmount()

    await waitFor(() =>
      expect(ipc.updateSettings).toHaveBeenCalledWith({
        chatInstructions: 'Answer in Portuguese. Keep it short.',
      }),
    )
  })

  it('saves once when the box loses focus and the view closes before the save lands', async () => {
    let finishSave = () => {}
    ipc.updateSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve({ ok: true })
        }),
    )
    const view = render(<ChatInstructionsSetting />)

    fireEvent.change(chatInstructionsBox(), { target: { value: 'Answer in Spanish.' } })
    fireEvent.blur(chatInstructionsBox())
    view.unmount()
    finishSave()

    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.chatInstructions).toBe('Answer in Spanish.'),
    )
    expect(ipc.updateSettings).toHaveBeenCalledOnce()
  })

  it('saves nothing when the text did not change', () => {
    render(<ChatInstructionsSetting />)

    fireEvent.blur(chatInstructionsBox())

    expect(ipc.updateSettings).not.toHaveBeenCalled()
  })
})
