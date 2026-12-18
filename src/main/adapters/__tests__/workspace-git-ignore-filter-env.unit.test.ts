import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeChildProcesses } from '../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../test-support/platform-file-system'

/**
 * R6 P3-8: git finds the global excludes file through HOME, or USERPROFILE / HOMEDRIVE+HOMEPATH on
 * Windows, so the watcher's ignore filter runs git with the user's environment, as runGit does,
 * and only once the login-shell environment is ready.
 */
interface ExecCall {
  readonly args: readonly string[]
  readonly env: Record<string, string | undefined>
}

const calls: ExecCall[] = []
const shell = vi.hoisted(() => {
  let release: () => void = () => undefined
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return { ready, release: () => release() }
})

vi.mock('../../desktop-shell-environment-process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../desktop-shell-environment-process')>()),
  desktopShellEnvironmentReady: () => shell.ready,
}))

beforeAll(() => {
  installFakeChildProcesses(({ args, env }) => {
    calls.push({ args, env: { ...env } })
    return { stdout: args.includes('rev-parse') ? 'true\n' : '' }
  })
})
afterAll(restoreNodePlatformServices)

beforeEach(() => {
  calls.length = 0
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('workspace git-ignore filter environment', () => {
  it('runs git with the Windows home variables, after the shell environment is ready', async () => {
    vi.stubEnv('USERPROFILE', 'C:\\Users\\me')
    vi.stubEnv('HOMEDRIVE', 'C:')
    vi.stubEnv('HOMEPATH', '\\Users\\me')
    vi.stubEnv('XDG_CONFIG_HOME', '/home/me/.config')
    const { WorkspaceGitIgnoreFilter } = await import('../workspace-git-ignore-filter')

    const created = WorkspaceGitIgnoreFilter.create('/repo')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual([])
    shell.release()
    await created

    expect(calls[0]?.env).toMatchObject({
      USERPROFILE: 'C:\\Users\\me',
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\me',
      XDG_CONFIG_HOME: '/home/me/.config',
    })
  })
})
