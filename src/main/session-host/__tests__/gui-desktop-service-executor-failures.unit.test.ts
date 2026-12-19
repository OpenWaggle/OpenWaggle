import { DESKTOP_SERVICE_LIMITS, type DesktopServiceCommand } from '@shared/types/desktop-service'
import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isReadOnlyDesktopCommand } from '../../application/desktop-service-read-only'
import {
  BrowserPreviewActionNotPerformedError,
  BrowserPreviewActionRefusedError,
} from '../../ports/browser-preview-automation-service'
import {
  browserClickCommand,
  browserCommand,
  envelope,
  executorHarness,
} from './gui-desktop-service-executor.test-harness'

const warn = vi.hoisted(() => vi.fn())

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }),
}))

const snapshotCommand = { ...browserCommand, operation: 'snapshot' as const }
const evaluateCommand = {
  ...browserCommand,
  operation: 'evaluate' as const,
  input: { expression: 'document.title' },
}

describe('GUI desktop executor failures', () => {
  beforeEach(() => warn.mockReset())

  it('fails a read plainly with its reason and logs it', async () => {
    const instance = executorHarness({
      browser: { snapshot: () => Effect.fail(new Error('No preview tab is open.')) },
    })

    const completion = await instance.executor.execute(envelope(snapshotCommand), 'lease-one')

    expect(completion).toEqual({
      commandId: 'command-one',
      outcome: 'failure',
      message: 'No preview tab is open.',
    })
    expect(warn).toHaveBeenCalledWith('A desktop operation failed', {
      service: 'browser',
      operation: 'snapshot',
      interrupted: false,
      error: 'No preview tab is open.',
    })
  })

  it('fails an interrupted read plainly: nothing on the desktop changed', async () => {
    const started = Promise.withResolvers<void>()
    const instance = executorHarness({
      browser: {
        status: () => Effect.sync(() => started.resolve()).pipe(Effect.andThen(Effect.never)),
      },
    })
    const running = instance.executor.execute(envelope(), 'lease-one')
    await started.promise
    instance.executor.cancel('command-one')

    const completion = await running
    expect(completion).toMatchObject({ outcome: 'failure' })
    expect(completion).not.toHaveProperty('uncertain')
    expect(warn).toHaveBeenCalledWith(
      'A desktop operation failed',
      expect.objectContaining({ operation: 'status', interrupted: true }),
    )
  })

  // #581: every uncertain failure used to reach the agent as the same generic text, though the
  // desktop log named the reason. It stays uncertain (never replayed) but keeps its reason.
  it.each<[string, DesktopServiceCommand]>([
    ['Open', { ...browserCommand, operation: 'open', input: { url: 'localhost:5173' } }],
    ['Navigate', { ...browserCommand, operation: 'navigate', input: { url: 'localhost:5173' } }],
    ['Resize', { ...browserCommand, operation: 'resize', input: { mode: 'fill' } }],
    [
      'Set appearance',
      { ...browserCommand, operation: 'setAppearance', input: { colorScheme: 'dark' } },
    ],
    ['Click', browserClickCommand],
    ['Type', { ...browserCommand, operation: 'type', input: { text: 'hello' } }],
    ['Key press', { ...browserCommand, operation: 'press', input: { key: 'Enter' } }],
    ['Scroll', { ...browserCommand, operation: 'scroll', input: { deltaY: 200 } }],
    ['Evaluate', evaluateCommand],
    ['Start recording', { ...browserCommand, operation: 'startRecording', input: {} }],
    ['Stop recording', { ...browserCommand, operation: 'stopRecording', input: {} }],
  ])('keeps a failed %s uncertain, named with its reason', async (label, command) => {
    const reason = 'Browser preview action timed out within 15000 ms.'
    const instance = executorHarness({
      browser: { [command.operation]: () => Effect.fail(new Error(reason)) },
    })

    const completion = await instance.executor.execute(envelope(command), 'lease-one')

    expect(completion).toEqual({
      commandId: 'command-one',
      outcome: 'failure',
      uncertain: true,
      message: `${label} failed: ${reason}`,
    })
    expect(warn).toHaveBeenCalledWith(
      'A desktop operation failed',
      expect.objectContaining({ operation: command.operation, error: reason }),
    )
  })

  it('bounds an uncertain failure reason to the desktop error length', async () => {
    const instance = executorHarness({
      browser: { click: () => Effect.fail(new Error('x'.repeat(5_000))) },
    })

    const completion = await instance.executor.execute(envelope(browserClickCommand), 'lease-one')

    expect(completion).toMatchObject({ outcome: 'failure', uncertain: true })
    expect(completion.outcome === 'failure' && completion.message).toHaveLength(
      DESKTOP_SERVICE_LIMITS.errorLength,
    )
  })

  it('keeps an interrupted action uncertain and says it was interrupted', async () => {
    const started = Promise.withResolvers<void>()
    const instance = executorHarness({
      browser: {
        click: () => Effect.sync(() => started.resolve()).pipe(Effect.andThen(Effect.never)),
      },
    })
    const running = instance.executor.execute(envelope(browserClickCommand), 'lease-one')
    await started.promise
    instance.executor.cancel('command-one')

    expect(await running).toEqual({
      commandId: 'command-one',
      outcome: 'failure',
      uncertain: true,
      message: 'Click was interrupted before it finished.',
    })
  })
})

// The desktop refused before doing anything, as a Session with no preview does: the agent gets that
// reason, not "could not be confirmed", so it can open a preview first (round 5 QA, P1-4).
describe('GUI desktop executor refusals', () => {
  const refusal = 'This session does not have a current browser preview.'
  const refuse = () => Effect.fail(new BrowserPreviewActionRefusedError(refusal))

  it.each<[DesktopServiceCommand['operation'], DesktopServiceCommand]>([
    ['navigate', { ...browserCommand, operation: 'navigate', input: { url: 'localhost:5173' } }],
    ['open', { ...browserCommand, operation: 'open', input: { url: 'localhost:5173' } }],
    ['click', browserClickCommand],
    ['evaluate', evaluateCommand],
  ])('fails a refused %s plainly with the refusal', async (operation, command) => {
    const instance = executorHarness({ browser: { [operation]: refuse } })

    const completion = await instance.executor.execute(envelope(command), 'lease-one')

    expect(completion).toEqual({ commandId: 'command-one', outcome: 'failure', message: refusal })
  })

  // #581: an action that failed at a step before its first effect fails plainly with its reason.
  it.each<[DesktopServiceCommand['operation'], DesktopServiceCommand]>([
    ['evaluate', evaluateCommand],
    ['click', browserClickCommand],
    ['navigate', { ...browserCommand, operation: 'navigate', input: { url: 'localhost:5173' } }],
  ])('fails a %s that did not act plainly with its reason', async (operation, command) => {
    const reason = 'Nothing happened, for this reason.'
    const instance = executorHarness({
      browser: {
        [operation]: () => Effect.fail(new BrowserPreviewActionNotPerformedError(reason)),
      },
    })

    const completion = await instance.executor.execute(envelope(command), 'lease-one')

    expect(completion).toEqual({ commandId: 'command-one', outcome: 'failure', message: reason })
  })

  it('keeps an action uncertain when the refusal is only the cause of a later failure', async () => {
    const instance = executorHarness({
      browser: {
        click: () =>
          Effect.fail(
            new Error('Clicked, then lost the page.', {
              cause: new BrowserPreviewActionRefusedError(refusal),
            }),
          ),
      },
    })

    const completion = await instance.executor.execute(envelope(browserClickCommand), 'lease-one')

    expect(completion).toMatchObject({ outcome: 'failure', uncertain: true })
  })
})

describe('read-only desktop commands', () => {
  it.each<[DesktopServiceCommand, boolean]>([
    [browserCommand, true],
    [snapshotCommand, true],
    [{ ...browserCommand, operation: 'waitFor', input: { text: 'Ready' } }, true],
    [{ service: 'browser', operation: 'inspectOwner', ownerKey: 'session-one' }, true],
    [browserClickCommand, false],
    [evaluateCommand, false],
    [{ service: 'browser', operation: 'deleteOwner', ownerKey: 'session-one' }, false],
  ])('classifies %o as read-only: %s', (command, readOnly) => {
    expect(isReadOnlyDesktopCommand(command)).toBe(readOnly)
  })
})
