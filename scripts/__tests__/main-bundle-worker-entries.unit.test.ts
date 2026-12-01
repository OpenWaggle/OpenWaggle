import { describe, expect, it } from 'vitest'
import { MAIN_WORKER_FILES, mainWorkerEntryFailures } from '../main-bundle-worker-entries'

const EMITTED = new Set(['boot.js', 'index.js', ...MAIN_WORKER_FILES])

describe('the main worker entries check', () => {
  it('passes a build with every entry beside a one-file main bundle', () => {
    expect(mainWorkerEntryFailures(EMITTED, ['index.js'])).toEqual([])
  })

  it.each(MAIN_WORKER_FILES)('fails a build that did not emit %s', (file) => {
    const emitted = new Set([...EMITTED].filter((name) => name !== file))

    expect(mainWorkerEntryFailures(emitted, ['index.js'])).toEqual([
      expect.stringContaining(`out/main/${file} is missing`),
    ])
  })

  // The parser starts its entry from `__dirname`: a chunk in a subdirectory would look there.
  it('fails a main chunk emitted outside out/main itself', () => {
    expect(mainWorkerEntryFailures(EMITTED, ['index.js', 'chunks/attachments.js'])).toEqual([
      expect.stringContaining('out/main/chunks/attachments.js is not beside the worker entries'),
    ])
  })
})
