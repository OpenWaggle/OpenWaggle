import { afterEach, describe, expect, it, vi } from 'vitest'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/gitlab-driver/gitlab-capabilities'
import {
  type FakeChildRun,
  installFakeChildProcesses,
} from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'
import { loadGitlabDriver, runGlab } from '../change-request-provider-runtime'

afterEach(() => {
  restoreNodePlatformServices()
  vi.unstubAllEnvs()
})

describe("the GitLab driver's glab runner", () => {
  it('sends a body on standard input, without the GitLab token variables', async () => {
    vi.stubEnv('GITLAB_TOKEN', 'test-token-value')
    const runs: FakeChildRun[] = []
    installFakeChildProcesses((run) => {
      runs.push(run)
      return { stdout: '{"iid":7}', code: 0 }
    })

    const result = await runGlab(['api', '--method', 'POST', 'projects/1/notes', '--input', '-'], {
      input: '{"body":"hi"}',
    })

    expect(result).toEqual({
      stdout: '{"iid":7}',
      stderr: '',
      code: 0,
      missing: false,
      cut: false,
    })
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      command: 'glab',
      args: ['api', '--method', 'POST', 'projects/1/notes', '--input', '-'],
      input: '{"body":"hi"}',
    })
    expect(runs[0]?.env?.GITLAB_TOKEN).toBeUndefined()
  })

  it('runGlab passes the output bound to the runner and says when it cut the output', async () => {
    // The GitLab driver bounds a job log; without the bound runGlab dropped, the log read whole.
    installFakeChildProcesses(() => ({
      stdout: 'HTTP/2.0 200 OK\n\nline one\nline two\n',
      code: 0,
    }))

    const result = await runGlab(['api', 'projects/1/jobs/9/trace'], { maxBuffer: 25 })

    expect(result).toMatchObject({ stdout: 'HTTP/2.0 200 OK\n\nline one', cut: true })
  })

  it('reports a glab that is not installed, and never throws', async () => {
    installFakeChildProcesses(() => ({ notStarted: 'NotFound' }))

    await expect(runGlab(['api', 'user'])).resolves.toMatchObject({ code: 1, missing: true })
  })
})

describe('the GitLab driver of the Session Host', () => {
  it('is the glab api driver, with the capabilities the registry declared', async () => {
    const driver = await loadGitlabDriver()

    expect(driver.id).toBe('gitlab')
    expect(driver.capabilities).toEqual(GITLAB_CHANGE_REQUEST_CAPABILITIES)
    // Every call names its project and host, so no read needs a checkout.
    expect(driver.needsCheckout).toBeUndefined()
  })
})
