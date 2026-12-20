import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import {
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { hostName } from '../../platform/platform-info'
import { currentHolderPlace } from '../process-file-lock-holder'

afterEach(restoreNodePlatformServices)

describe('currentHolderPlace', () => {
  it('is the host name and the pid namespace link on Linux', async () => {
    installFileSystemOverrides({
      readLink: (path) =>
        path === '/proc/self/ns/pid'
          ? Effect.succeed('pid:[4026531836]')
          : Effect.fail(fileSystemFailure('NotFound', 'readLink', { path })),
    })

    await expect(runPlatformEffect(currentHolderPlace('linux'))).resolves.toEqual({
      host: hostName(),
      pidNamespace: 'pid:[4026531836]',
    })
  })

  it('is none on Linux when the pid namespace cannot be read', async () => {
    installFileSystemOverrides({
      readLink: (path) => Effect.fail(fileSystemFailure('PermissionDenied', 'readLink', { path })),
    })

    await expect(runPlatformEffect(currentHolderPlace('linux'))).resolves.toBeNull()
  })

  it('names no pid namespace on a system without them', async () => {
    await expect(runPlatformEffect(currentHolderPlace('darwin'))).resolves.toEqual({
      host: hostName(),
      pidNamespace: '-',
    })
  })
})
