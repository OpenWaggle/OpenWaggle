import { describe, expect, it, vi } from 'vitest'
import { startOAuth, submitCode } from '../provider-sign-in-flows'
import { recordingEnvironment, testOAuth } from './provider-sign-in.test-support'

vi.mock('../../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}))

describe('OAuth selection flow', () => {
  it('surfaces Pi OAuth choices and resolves with the selected option', async () => {
    let selectedOption: string | undefined
    const oauth = testOAuth(['openai'], async (handlers) => {
      selectedOption = await handlers.onSelect({
        message: 'Choose a sign-in method',
        options: [
          { id: 'browser', label: 'Browser login' },
          { id: 'device-code', label: 'Device code' },
        ],
      })
    })
    const { environment, statuses } = recordingEnvironment(oauth)
    const flow = startOAuth('openai', environment)

    await vi.waitFor(() => {
      expect(statuses.some((status) => status.type === 'awaiting-selection')).toBe(true)
    })
    submitCode('openai', 'device-code')
    await flow

    const selectionStatus = statuses.find((status) => status.type === 'awaiting-selection')
    if (selectionStatus?.type !== 'awaiting-selection') {
      throw new Error('OAuth selection status was not emitted')
    }

    expect(selectionStatus.selection.options.map((option) => option.id)).toEqual([
      'browser',
      'device-code',
    ])
    expect(selectedOption).toBe('device-code')
    expect(statuses).toContainEqual({ type: 'success', provider: 'openai' })
  })
})
