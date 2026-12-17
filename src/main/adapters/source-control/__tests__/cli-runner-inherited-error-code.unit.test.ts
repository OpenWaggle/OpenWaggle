import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeChildProcesses } from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

vi.mock('../../../env', () => ({ getSourceControlCliEnv: () => ({}) }))

const { runCli } = await import('../cli-runner')

afterEach(() => {
  restoreNodePlatformServices()
})

/*
 * Bun gave some child-process errors a `code` on their prototype, which a missing executable
 * was once read through; the spawner now names the reason itself on every runtime.
 */
describe('runCli error codes', () => {
  it.each(['NotFound', 'PermissionDenied'] as const)(
    'reports an executable that cannot start (%s) as missing',
    async (reason) => {
      installFakeChildProcesses(() => ({ notStarted: reason }))

      await expect(runCli('gh', ['--version'], '/repository')).resolves.toMatchObject({
        code: 1,
        missing: true,
      })
    },
  )
})
