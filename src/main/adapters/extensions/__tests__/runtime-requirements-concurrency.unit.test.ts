import path from 'node:path'
import type { OpenWaggleExtensionManifest } from '@shared/schemas/extensions'
import * as Effect from 'effect/Effect'
import * as PlatformError from 'effect/PlatformError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFileSystemOverrides } from '../../../test-support/platform-file-system'

const { getSafeChildEnvMock } = vi.hoisted(() => ({
  getSafeChildEnvMock: vi.fn(),
}))

vi.mock('../../../env', () => ({ getSafeChildEnv: getSafeChildEnvMock }))

import { diagnoseRuntimeRequirements } from '../runtime-requirements'

const MANIFEST = {
  manifestVersion: 1,
  id: 'sample-extension',
  name: 'Sample Extension',
  version: '1.0.0',
  sdk: { openwaggle: '>=0.1.0 <0.2.0' },
  sourceFiles: [],
  builtArtifacts: [],
  runtimeRequirements: [
    {
      kind: 'binary',
      id: 'sample.binary',
      label: 'Sample binary',
      binary: 'sample-cli',
    },
  ],
} satisfies OpenWaggleExtensionManifest

function pendingOperation() {
  let release: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pending, release: () => release?.() }
}

const accessMock = vi.fn<(filePath: string) => Promise<void>>()

describe('extension runtime requirement concurrency', () => {
  let restore = () => {}

  beforeEach(() => {
    accessMock.mockReset()
    getSafeChildEnvMock.mockReset()
    // Whether a candidate may be run is read from its `stat`.
    restore = installFileSystemOverrides({
      stat: (filePath) =>
        Effect.promise(() => accessMock(filePath)).pipe(
          Effect.andThen(
            Effect.fail(
              PlatformError.systemError({
                _tag: 'NotFound',
                module: 'FileSystem',
                method: 'stat',
                pathOrDescriptor: filePath,
              }),
            ),
          ),
        ),
    }).restore
  })

  afterEach(() => restore())

  it('probes independent PATH candidates concurrently', async () => {
    const operation = pendingOperation()
    getSafeChildEnvMock.mockReturnValue({ PATH: ['/first', '/second'].join(path.delimiter) })
    accessMock.mockImplementation(async () => {
      await operation.pending
    })

    const diagnosis = diagnoseRuntimeRequirements({
      packagePath: '/extension',
      manifest: MANIFEST,
    })
    await vi.waitFor(() => expect(accessMock).toHaveBeenCalledTimes(2))
    operation.release()

    await expect(diagnosis).resolves.toMatchObject([{ code: 'runtime-requirement-missing' }])
  })
})
