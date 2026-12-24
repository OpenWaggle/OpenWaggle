import type { ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'
import { LineupId } from '@shared/types/brand'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GEMINI, GPT, OPUS } from './parallel-waggle-groups.test-support'
import { apiMocks } from './ask-other-models.api-mocks'
import {
  answerDefault,
  lineup,
  modelRows,
  onClose,
  picked,
  renderDialog,
  resetPickerTest,
} from './ask-other-models.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./ask-other-models.api-mocks')).apiMocks,
  ),
}))

beforeEach(resetPickerTest)

describe('Ask other models: loading the default lineup', () => {
  it('waits for the default before it offers to add a model, then offers it', async () => {
    let answer: (value: ParallelWaggleDefaultLineups) => void = () => undefined
    apiMocks.getDefaultLineups.mockReturnValue(
      new Promise<ParallelWaggleDefaultLineups>((resolve) => {
        answer = resolve
      }),
    )
    await renderDialog()

    const add = await screen.findByRole('combobox', { name: 'Add a model' })
    expect(add).toBeDisabled()
    expect(screen.getByRole('list', { name: 'Models to ask' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Ask other models' })).toBeDisabled()

    answer({
      effective: lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]),
      ownId: LineupId('default'),
      projectId: null,
    })

    await waitFor(() => expect(modelRows()).toHaveLength(1))
    expect(screen.getByRole('combobox', { name: 'Add a model' })).toBeEnabled()
    expect(screen.getByRole('list', { name: 'Models to ask' })).toHaveAttribute(
      'aria-busy',
      'false',
    )
  })

  it('says calmly that the default could not be read, and lets the person add models', async () => {
    apiMocks.getDefaultLineups.mockRejectedValue(new Error('The Session Host is stopping.'))
    await renderDialog()

    expect(await screen.findByRole('status')).toHaveTextContent(
      'The default lineup could not be read, so the list starts empty. Add the models to ask.',
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Add a model' })).toBeEnabled()
    expect(modelRows()).toHaveLength(0)
  })

  it('lists a model once when the default lineup names it twice', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    answerDefault(
      lineup([
        { model: GPT, thinkingLevel: 'medium', attempts: 1 },
        { model: GPT, thinkingLevel: 'high', attempts: 2 },
        { model: GEMINI, thinkingLevel: 'medium', attempts: 1 },
      ]),
    )
    await renderDialog({ sourceModel: OPUS })

    await waitFor(() => expect(modelRows()).toHaveLength(2))
    expect(picked().getAllByText('GPT-5')).toHaveLength(1)
    expect(errors).not.toHaveBeenCalledWith(expect.stringContaining('same key'), expect.anything())
    errors.mockRestore()
  })
})

describe('Ask other models: Escape in an attempts field', () => {
  it('takes back the typed number and leaves the window open, with the other edits kept', async () => {
    answerDefault(
      lineup([
        { model: GPT, thinkingLevel: 'medium', attempts: 1 },
        { model: GEMINI, thinkingLevel: 'medium', attempts: 1 },
      ]),
    )
    await renderDialog({ sourceModel: null })
    await waitFor(() => expect(modelRows()).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Gemini 3' }))
    const field = screen.getByLabelText('Attempts for GPT-5')
    fireEvent.change(field, { target: { value: '3' } })

    // The browser closes a dialog on the key's default; the field keeps it from doing so.
    const notPrevented = fireEvent.keyDown(field, { key: 'Escape' })

    expect(notPrevented).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Attempts for GPT-5')).toHaveValue('1')
    expect(picked().queryByText('Gemini 3')).toBeNull()
  })

  it('still closes on an Escape outside a stepper', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]))
    await renderDialog()
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    const notPrevented = fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), {
      key: 'Escape',
    })

    expect(notPrevented).toBe(true)
  })
})
