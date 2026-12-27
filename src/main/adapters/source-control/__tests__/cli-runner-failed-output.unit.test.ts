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
      cut: false,
    })
  })

  it('cliResult says the output is only its start when maxBuffer stopped the CLI', async () => {
    // A GitLab job log is up to 100 MB by default; the driver bounds what it reads.
    installFakeChildProcesses(() => ({ code: 0, stdout: 'line one\nline two\n', stderr: '' }))

    await expect(runCli('glab', ['api'], '/repository', { maxBuffer: 9 })).resolves.toEqual({
      stdout: 'line one\n',
      stderr: '',
      code: 1,
      missing: false,
      cut: true,
    })
  })
})
