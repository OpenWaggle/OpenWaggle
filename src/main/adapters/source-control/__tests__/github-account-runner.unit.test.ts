import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliResult } from '../cli-runner'

const { runCliMock, readHostsMock } = vi.hoisted(() => ({
  runCliMock: vi.fn(),
  readHostsMock: vi.fn(),
}))

vi.mock('../cli-runner', () => ({ runCli: runCliMock }))
vi.mock('../../../services/source-control/cli-host-config', () => ({
  readSourceControlCliHosts: readHostsMock,
}))

const { createGithubAccountRunner } = await import('../github-account-runner')

function cli(partial: Partial<CliResult>) {
  return { stdout: '', stderr: '', code: 0, missing: false, ...partial } satisfies CliResult
}

const REPO_NOT_FOUND = cli({
  code: 1,
  stderr: "GraphQL: Could not resolve to a Repository with the name 'acme/app'. (repository)",
})

function accounts(...logins: [string, boolean][]) {
  readHostsMock.mockResolvedValue({
    github: [
      { host: 'github.com', accounts: logins.map(([login, active]) => ({ login, active })) },
    ],
    gitlab: [],
  })
}

function tokenEnv(call: unknown[]) {
  const options = call[3]
  return typeof options === 'object' && options !== null && 'env' in options
    ? options.env
    : undefined
}

describe('running a GitHub write as the remembered account', () => {
  beforeEach(() => {
    runCliMock.mockReset()
    readHostsMock.mockReset()
  })

  it("runs a write as gh's active account when none is remembered", async () => {
    accounts(['jdoe', true], ['jdoe_acme', false])
    runCliMock.mockResolvedValueOnce(cli({ stdout: 'ok' }))
    const runner = createGithubAccountRunner('github.com', { preferredLogin: null })

    await expect(runner.runWrite(['pr', 'checkout', '1'], '/work')).resolves.toMatchObject({
      stdout: 'ok',
    })

    expect(runCliMock).toHaveBeenCalledTimes(1)
    expect(tokenEnv(runCliMock.mock.calls[0] ?? [])).toBeUndefined()
  })

  it('runs a write once, as the remembered account, with its own token', async () => {
    accounts(['jdoe', true], ['jdoe_acme', false])
    runCliMock
      .mockResolvedValueOnce(cli({ stdout: 'gho_acme_token\n' }))
      .mockResolvedValueOnce(REPO_NOT_FOUND)
    const runner = createGithubAccountRunner('github.com', { preferredLogin: 'jdoe_acme' })

    await expect(runner.runWrite(['pr', 'checkout', '1'], '/work')).resolves.toBe(REPO_NOT_FOUND)

    expect(runCliMock).toHaveBeenCalledTimes(2)
    expect(tokenEnv(runCliMock.mock.calls[1] ?? [])).toMatchObject({ GH_TOKEN: 'gho_acme_token' })
  })

  it('uses GH_ENTERPRISE_TOKEN for an Enterprise Server host', async () => {
    readHostsMock.mockResolvedValue({
      github: [
        {
          host: 'ghe.acme.io',
          accounts: [
            { login: 'jdoe', active: true },
            { login: 'svc', active: false },
          ],
        },
      ],
      gitlab: [],
    })
    runCliMock
      .mockResolvedValueOnce(cli({ stdout: 'ghe_token\n' }))
      .mockResolvedValueOnce(cli({ stdout: '{}' }))
    const runner = createGithubAccountRunner('ghe.acme.io', { preferredLogin: 'svc' })

    await runner.runWrite(['pr', 'checkout', '1'], '/work')

    expect(tokenEnv(runCliMock.mock.calls[1] ?? [])).toMatchObject({
      GH_ENTERPRISE_TOKEN: 'ghe_token',
    })
  })

  it('refuses a write rather than run it as another account when a token cannot be read', async () => {
    accounts(['jdoe', true], ['jdoe_acme', false])
    runCliMock.mockResolvedValueOnce(cli({ code: 1, stderr: 'no token' }))
    const runner = createGithubAccountRunner('github.com', { preferredLogin: 'jdoe_acme' })

    await expect(runner.runWrite(['pr', 'checkout', '1'], '/work')).resolves.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('@jdoe_acme'),
    })
    expect(runCliMock).toHaveBeenCalledTimes(1)
  })
})
