import { ParallelWaggleGroupId } from '@shared/types/brand'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/queries/query-keys'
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
  STARTED,
  NODE,
  PROJECT,
  SESSION,
} from './ask-other-models.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./ask-other-models.api-mocks')).apiMocks,
  ),
}))

beforeEach(resetPickerTest)

// The picker loads lazily through its host, which gives it the first load's models and groups.
describe('Ask other models: the picker', () => {
  it('shows the message it asks about', async () => {
    answerDefault(null)
    await renderDialog()

    const dialog = await screen.findByRole('dialog', { name: 'Ask other models' })
    expect(within(dialog).getByText('Rename the helper to buildPlan.')).toBeInTheDocument()
  })

  it('starts from the default lineup’s models, without the Session’s own', async () => {
    answerDefault(
      lineup([
        { model: OPUS, thinkingLevel: 'medium', attempts: 2 },
        { model: GPT, thinkingLevel: 'high', attempts: 2 },
        { model: GEMINI, thinkingLevel: 'medium', attempts: 1 },
      ]),
    )
    await renderDialog({ sourceModel: OPUS })

    await waitFor(() => expect(modelRows()).toHaveLength(2))
    expect(picked().getByText('GPT-5')).toBeInTheDocument()
    expect(picked().getByText('Gemini 3')).toBeInTheDocument()
    expect(picked().queryByText('Opus 4')).toBeNull()
    expect(screen.getByLabelText('Attempts for GPT-5')).toHaveValue('2')
    // The Session is the group's first Attempt: 3 more, and itself.
    expect(screen.getByText('4 attempts with this session')).toBeInTheDocument()
    expect(apiMocks.getDefaultLineups).toHaveBeenCalledWith(PROJECT)
  })

  it('reads the default of no project for a Chat', async () => {
    answerDefault(null)
    await renderDialog({ projectPath: null })

    await waitFor(() => expect(apiMocks.getDefaultLineups).toHaveBeenCalledWith(null))
  })

  it('starts empty with no default lineup, and asks nobody until a model is added', async () => {
    answerDefault(null)
    await renderDialog()

    const ask = await screen.findByRole('button', { name: 'Ask other models' })
    expect(modelRows()).toHaveLength(0)
    expect(ask).toBeDisabled()

    fireEvent.change(screen.getByRole('combobox', { name: 'Add a model' }), {
      target: { value: String(GPT) },
    })

    expect(await picked().findByText('GPT-5')).toBeInTheDocument()
    expect(ask).toBeEnabled()
  })

  it('adds a model once, changes its attempts and removes another', async () => {
    answerDefault(
      lineup([
        { model: GPT, thinkingLevel: 'medium', attempts: 1 },
        { model: GEMINI, thinkingLevel: 'medium', attempts: 1 },
      ]),
    )
    await renderDialog({ sourceModel: null })
    await waitFor(() => expect(modelRows()).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Increase Attempts for GPT-5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Gemini 3' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Add a model' }), {
      target: { value: String(OPUS) },
    })

    await waitFor(() => expect(picked().getByText('Opus 4')).toBeInTheDocument())
    expect(picked().queryByText('Gemini 3')).toBeNull()
    expect(screen.getByLabelText('Attempts for GPT-5')).toHaveValue('2')
    // A model already in the list is no longer offered.
    const options = within(screen.getByRole('combobox', { name: 'Add a model' }))
      .getAllByRole('option')
      .map((option) => option.textContent)
    expect(options).toEqual(['Add a model…', 'Gemini 3'])
  })
})

describe('Ask other models: asking', () => {
  it('asks the models of the picker, then opens the group’s Overview', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'high', attempts: 2 }]))
    apiMocks.askOtherModels.mockResolvedValue({
      status: 'applied',
      group: { ...STARTED, id: ParallelWaggleGroupId('ask-group') },
      createdMemberIds: [],
    })
    const { router, client } = await renderDialog({ sourceModel: OPUS })
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(apiMocks.askOtherModels).toHaveBeenCalledExactlyOnceWith({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      sessionId: SESSION,
      messageNodeId: NODE,
      models: [{ model: GPT, thinkingLevel: 'high', attempts: 2 }],
    })
    await waitFor(() => expect(router.state.location.pathname).toBe('/parallel-waggle/ask-group'))
    // The group is in the cached list at once, before the Host's event arrives.
    expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([
      expect.objectContaining({ id: 'ask-group' }),
    ])
  })

  it('shows the Host’s sentence calmly when it refuses, and keeps the picker as it was', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]))
    apiMocks.askOtherModels.mockResolvedValue({
      status: 'refused',
      code: 'source-not-eligible',
      message:
        'That Session was in a Parallel Waggle, and stays in its history. Fork it to ask other models.',
    })
    const { router } = await renderDialog()
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That Session was in a Parallel Waggle, and stays in its history. Fork it to ask other models.',
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/sessions/session-1')
    expect(screen.getByRole('button', { name: 'Ask other models' })).toBeEnabled()
    expect(modelRows()).toHaveLength(1)
  })

  it('says so when the call fails, and asks again under the same key', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]))
    apiMocks.askOtherModels.mockRejectedValueOnce(new Error('The Session Host is stopping.'))
    apiMocks.askOtherModels.mockResolvedValueOnce({
      status: 'applied',
      group: STARTED,
      createdMemberIds: [],
    })
    await renderDialog()
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The Session Host is stopping.')
    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [first, second] = apiMocks.askOtherModels.mock.calls.map(([command]) => command)
    expect(first.idempotencyKey).toBe(second.idempotencyKey)
  })

  it('asks under a new key when the models changed after a failed call', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]))
    apiMocks.askOtherModels.mockRejectedValueOnce(new Error('The Session Host is stopping.'))
    apiMocks.askOtherModels.mockResolvedValueOnce({
      status: 'applied',
      group: STARTED,
      createdMemberIds: [],
    })
    await renderDialog()
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The Session Host is stopping.')
    fireEvent.click(screen.getByRole('button', { name: 'Increase Attempts for GPT-5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ask other models' }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [first, second] = apiMocks.askOtherModels.mock.calls.map(([command]) => command)
    expect(second.models).toEqual([{ model: GPT, thinkingLevel: 'medium', attempts: 2 }])
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
  })

  it('cancels without asking', async () => {
    answerDefault(lineup([{ model: GPT, thinkingLevel: 'medium', attempts: 1 }]))
    await renderDialog()
    await waitFor(() => expect(modelRows()).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onClose).toHaveBeenCalled()
    expect(apiMocks.askOtherModels).not.toHaveBeenCalled()
  })
})
