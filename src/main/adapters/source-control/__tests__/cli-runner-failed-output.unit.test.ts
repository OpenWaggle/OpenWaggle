import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeChildProcesses } from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

vi.mock('../../../env', () => ({ getSourceControlCliEnv: () => ({}) }))

const { runCli } = await import('../cli-runner')

afterEach(() => {
  restoreNodePlatformServices()
})

describe('runCli failed output', () => {
  it('keeps the output and exit code of a failed run', async () => {
    installFakeChildProcesses(() => ({
      code: 1,
      stdout: 'partial output',
      stderr: 'no pull requests found',
    }))

    await expect(runCli('gh', ['pr', 'view'], '/repository')).resolves.toEqual({
      stdout: 'partial output',
      stderr: 'no pull requests found',
      code: 1,
      missing: false,
    })
  })
})
