import { beforeEach, describe, expect, it } from 'vitest'
import {
  execFileMock,
  loadGitHandlers,
  registeredHandler,
  resetGitHandlerMocks,
  showMessageBoxMock,
} from './git-handler.test-harness'

describe('the Revert all confirmation of a repository that hides untracked files', () => {
  let registerGitHandlers: Awaited<ReturnType<typeof loadGitHandlers>>['registerGitHandlers']

  beforeEach(async () => {
    resetGitHandlerMocks()
    ;({ registerGitHandlers } = await loadGitHandlers())
  })

  it('does not promise to delete untracked files the repository hides from Status', async () => {
    showMessageBoxMock.mockResolvedValue({ response: 0 })
    execFileMock.mockImplementation(
      (
        _command: string,
        args: string[],
        _options: unknown,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) =>
        callback(
          null,
          args.join(' ') === 'config --type=bool --get status.showUntrackedFiles'
            ? 'false\n'
            : '/tmp/repo\n',
          '',
        ),
    )

    registerGitHandlers()
    await registeredHandler('git:working-tree:revert-all')?.(
      { sender: { id: 'renderer' } },
      '/tmp/repo',
    )

    expect(showMessageBoxMock.mock.calls[0]?.[1].detail).toBe(
      'This resets all tracked and staged changes to HEAD. Untracked files are kept, because your Git settings set status.showUntrackedFiles to no, and so are ignored files and nested Git repositories. If a file, folder or nested repository that Git does not track is in the way of a tracked file Revert all has to restore, nothing is changed. This cannot be undone.',
    )
  })
})
