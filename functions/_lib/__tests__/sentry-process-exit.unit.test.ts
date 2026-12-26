import { describe, expect, it } from 'vitest'
import { scrubSentryEvent } from '../sentry-scrub'

// OPENWAGGLE-A and OPENWAGGLE-B: both GPU process exits reached Sentry titled `unknown`.
describe('process exit reports', () => {
  it('names the exit of a release that sent only `unknown` and the tags', () => {
    const tags = {
      'openwaggle.exited_process': 'GPU',
      'openwaggle.process_exit': 'abnormal-exit',
    }

    expect(scrubSentryEvent({ message: 'unknown', level: 'warning', tags })).toEqual({
      message: "'GPU' process exited with 'abnormal-exit'",
      level: 'warning',
      tags,
    })
  })

  it('writes no message from a process type or path Electron did not give', () => {
    const scrubbed = scrubSentryEvent({
      message: 'crashed at /Users/alice/acme-secret/notes.md',
      tags: { 'openwaggle.exited_process': 'acme-secret', 'openwaggle.process_exit': 'crashed' },
    })

    expect(scrubbed).toMatchObject({ message: 'unknown' })
  })

  it('keeps the exit code of a release that sends one', () => {
    const scrubbed = scrubSentryEvent({
      message: 'unknown',
      tags: {
        'openwaggle.exited_process': 'GPU',
        'openwaggle.process_exit': 'crashed',
        'openwaggle.process_exit_code': '11',
      },
    })

    expect(scrubbed).toMatchObject({
      message: "'GPU' process exited with 'crashed' (exit code 11)",
    })
  })
})
