import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  installFakeChildProcesses,
  type FakeChildAnswer,
} from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

vi.mock('../../../desktop-shell-environment-process', () => ({
  desktopShellEnvironmentReady: () => Promise.resolve(),
}))

const { runGit } = await import('../run-git')

const MAX_BUFFER = 8

afterEach(() => {
  restoreNodePlatformServices()
})

/*
 * Bun reported a `maxBuffer` overflow with a code on the error's prototype, which decoding only
 * the error's own properties lost; the overflow then read as an unknown failure. Git's output is
 * now counted as it arrives, on every runtime.
 */
describe('runGit results', () => {
  it.each<[string, FakeChildAnswer, object]>([
    [
      'reports output past maxBuffer, cut at the bound',
      { stdout: 'diff --git a/x b/x' },
      { code: 1, stdout: 'diff --g', maxBufferExceeded: true, executionFailed: true },
    ],
    [
      'answers Git that could not start as an execution failure',
      { notStarted: 'NotFound' },
      { code: 1, stdout: '', stderr: '', executionFailed: true },
    ],
    [
      'answers Git ended by a signal as an execution failure',
      { signal: 'SIGSEGV', stderr: 'fatal' },
      { code: 1, stderr: 'fatal', executionFailed: true },
    ],
    [
      "keeps Git's own exit code and output",
      { code: 128, stdout: 'out', stderr: 'fatal' },
      { code: 128, stdout: 'out', stderr: 'fatal' },
    ],
  ])('%s', async (_name, answer, expected) => {
    installFakeChildProcesses(() => answer)

    const result = await runGit('/repository', ['diff'], { maxBuffer: MAX_BUFFER })

    expect(result).toMatchObject(expected)
  })

  it('writes the input to Git whole', async () => {
    const inputs: (string | undefined)[] = []
    installFakeChildProcesses((run) => {
      inputs.push(run.input)
      return {}
    })

    await runGit('/repository', ['check-ignore', '--stdin', '-z'], { input: 'a\0b\0' })

    expect(inputs).toEqual(['a\0b\0'])
  })
})
