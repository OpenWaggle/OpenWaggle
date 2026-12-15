import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { createFileEnvironmentIdentity } from '../file-environment-identity'

describe('the Environment identity file', () => {
  it('is created once, and every reader after that gets the same identity', async () => {
    const file = path.join(
      await temporaryTestDirectory('environment-'),
      'state',
      'environment.json',
    )

    const [first, second] = await Promise.all([
      Effect.runPromise(createFileEnvironmentIdentity(file).current()),
      Effect.runPromise(createFileEnvironmentIdentity(file).current()),
    ])
    const later = await Effect.runPromise(createFileEnvironmentIdentity(file).current())

    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toBe(first)
    expect(later).toBe(first)
  })
})
