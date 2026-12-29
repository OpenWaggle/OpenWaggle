import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSetupOutputTailEmitter, extractSetupOutputTail } from '../preparation-output-tail'

describe('preparation setup output tail', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('extracts the last 4 non-empty trimmed lines across mixed line endings', () => {
    const output = 'line 1\r\n\nline 2\rline 3   \n\nline 4\nline 5\nline 6\n'
    expect(extractSetupOutputTail(output)).toEqual(['line 3', 'line 4', 'line 5', 'line 6'])
  })

  it('throttles, deduplicates, and flushes setup output tail emissions', () => {
    let buffer = 'installing...\n'
    const emitted: (readonly string[])[] = []
    const emitter = createSetupOutputTailEmitter(
      () => buffer,
      (lines) => emitted.push(lines),
    )

    emitter.schedule()
    buffer += 'resolving packages...\n'
    emitter.schedule()
    expect(emitted).toEqual([])

    vi.advanceTimersByTime(150)
    expect(emitted).toEqual([['installing...', 'resolving packages...']])

    // Identical output does not re-emit on flush.
    emitter.flush()
    expect(emitted).toHaveLength(1)

    buffer += 'done in 1.2s\n'
    emitter.flush()
    expect(emitted).toEqual([
      ['installing...', 'resolving packages...'],
      ['installing...', 'resolving packages...', 'done in 1.2s'],
    ])
  })
})
