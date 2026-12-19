import { describe, expect, it } from 'vitest'
import { DesktopServiceCommandQueue } from '../desktop-service-command-queue'
import { isIndeterminateDesktopOperation } from '../desktop-service-errors'
import { browserCommand } from './desktop-service-broker.test-harness'

function dispatched(queue: DesktopServiceCommandQueue) {
  const pending = queue.execute(browserCommand, 'lease-one', new AbortController().signal)
  const [envelope] = queue.take('lease-one')
  if (envelope === undefined) throw new Error('Expected a dispatched command.')
  return { pending, commandId: envelope.commandId }
}

describe('desktop command queue failures', () => {
  // #581: the desktop's reason used to be dropped for the generic "could not be confirmed" text.
  it.each([
    [
      'Click failed: Browser preview action timed out within 15000 ms.',
      'Click failed: Browser preview action timed out within 15000 ms. It may have partly run, so it was not retried.',
    ],
    [
      'Evaluate failed: Browser preview JavaScript threw: Error: boom-test',
      'Evaluate failed: Browser preview JavaScript threw: Error: boom-test. It may have partly run, so it was not retried.',
    ],
  ])('keeps an uncertain failure indeterminate with its reason: %s', async (reason, expected) => {
    const queue = new DesktopServiceCommandQueue()
    const { pending, commandId } = dispatched(queue)

    queue.complete('lease-one', { commandId, outcome: 'failure', uncertain: true, message: reason })

    const error = await pending.then(
      () => undefined,
      (cause: unknown) => cause,
    )
    expect(isIndeterminateDesktopOperation(error)).toBe(true)
    expect(error).toHaveProperty('message', expected)
  })

  it('rejects a definite failure with its message, not as indeterminate', async () => {
    const queue = new DesktopServiceCommandQueue()
    const { pending, commandId } = dispatched(queue)

    queue.complete('lease-one', {
      commandId,
      outcome: 'failure',
      message: 'Click target not found.',
    })

    const error = await pending.then(
      () => undefined,
      (cause: unknown) => cause,
    )
    expect(isIndeterminateDesktopOperation(error)).toBe(false)
    expect(error).toHaveProperty('message', 'Click target not found.')
  })
})
