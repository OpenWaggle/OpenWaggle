import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { batchSshEnvironment } from '../run-git'

const BATCH = { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }

afterEach(() => {
  vi.unstubAllEnvs()
})

/** A global Git config that is the only one Git reads, with `lines` in it. */
async function isolatedGitConfig(lines: string) {
  const directory = await temporaryTestDirectory('ow-batch-ssh-')
  const file = path.join(directory, 'gitconfig')
  await fs.writeFile(file, lines)
  vi.stubEnv('GIT_CONFIG_GLOBAL', file)
  vi.stubEnv('GIT_CONFIG_SYSTEM', path.join(directory, 'no-system-config'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_SSH', '')
  vi.stubEnv('GIT_SSH_COMMAND', '')
}

describe('batchSshEnvironment', () => {
  it('defaults to BatchMode when the person chose no SSH command', async () => {
    await isolatedGitConfig('[user]\n\tname = mona\n')

    await expect(batchSshEnvironment()).resolves.toEqual(BATCH)
  })

  it('leaves GIT_SSH_COMMAND alone', async () => {
    await isolatedGitConfig('')
    vi.stubEnv('GIT_SSH_COMMAND', 'ssh -i /keys/mona')

    await expect(batchSshEnvironment()).resolves.toEqual({})
  })

  it('leaves GIT_SSH alone', async () => {
    await isolatedGitConfig('')
    vi.stubEnv('GIT_SSH', '/usr/local/bin/ssh-wrapper')

    await expect(batchSshEnvironment()).resolves.toEqual({})
  })

  it("leaves Git's core.sshCommand alone, which GIT_SSH_COMMAND would outrank", async () => {
    await isolatedGitConfig('[core]\n\tsshCommand = ssh -i /keys/mona\n')

    await expect(batchSshEnvironment()).resolves.toEqual({})
  })
})
