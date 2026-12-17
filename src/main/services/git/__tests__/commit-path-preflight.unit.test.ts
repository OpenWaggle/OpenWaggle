import { match } from '@diegogbrisa/ts-match'
import * as Effect from 'effect/Effect'
import type { PlatformError } from 'effect/PlatformError'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { answeringLikeExecFile } from '../../../adapters/git/__tests__/exec-file-script.test-support'
import { systemFailure } from '../../../adapters/git/__tests__/file-system-doubles.test-support'
import { installAlteredPlatform } from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

type GitCallback = (error: Error | null, stdout: string, stderr: string) => void

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  lstat: vi.fn(),
}))

beforeAll(() => {
  installAlteredPlatform({
    children: answeringLikeExecFile((...call) => Reflect.apply(mocks.execFile, undefined, call)),
    fileSystem: () => ({
      lstat: (file) => {
        const failure: PlatformError | undefined = mocks.lstat(file)
        return failure === undefined
          ? Effect.fail(systemFailure({ code: 'ENOENT', method: 'lstat', path: file }))
          : Effect.fail(failure)
      },
    }),
  })
})
afterAll(restoreNodePlatformServices)

const { commitGit } = await import('../commit')

const COMMIT_HASH = '0123456789abcdef0123456789abcdef01234567'

function filesystemFailure(code: 'EACCES' | 'EIO') {
  const message = `${code}: source path probe failed`
  return systemFailure({ code, method: 'lstat', path: '/tmp/repo/old.txt', message })
}

describe('selected commit path preflight', () => {
  beforeEach(() => {
    mocks.execFile.mockReset()
    mocks.lstat.mockReset()
  })

  it.each(['EACCES', 'EIO'] as const)(
    'does not mutate Git when rename-source occupancy fails with %s',
    async (errorCode) => {
      const mutations: string[] = []
      mocks.lstat.mockReturnValue(filesystemFailure(errorCode))
      mocks.execFile.mockImplementation(
        (_command: string, args: string[], _options: unknown, callback: GitCallback) => {
          const joined = args.join(' ')
          if (args.includes('update-index') || args.includes('add') || args.includes('commit')) {
            mutations.push(joined)
          }
          match(joined)
            .with('rev-parse --show-toplevel', () => callback(null, '/tmp/repo\n', ''))
            .with('rev-parse --is-inside-work-tree', () => callback(null, 'true\n', ''))
            .with('ls-files --unmerged', () => callback(null, '', ''))
            .when(
              () => args.includes('status'),
              () => callback(null, 'R  new.txt\0old.txt\0', ''),
            )
            .otherwise(() => callback(new Error(`Unexpected Git command: ${joined}`), '', ''))
        },
      )

      const result = await commitGit('/tmp/repo', {
        message: 'rename safely',
        amend: false,
        paths: ['new.txt'],
      })

      expect(result).toMatchObject({
        ok: false,
        code: 'unknown',
        message: expect.stringContaining(errorCode),
      })
      expect(mutations).toEqual([])
    },
  )

  it('streams thousands of long legal paths through two bounded mutation processes', async () => {
    const pathCount = 4_000
    const longSegment = 'legal-path-segment-'.repeat(8)
    const paths = Array.from(
      { length: pathCount },
      (_unused, index) =>
        `src/${longSegment}/${longSegment}/${longSegment}/${String(index)}-line\nbreak\ttab\\slash.ts`,
    )
    const mutationCommands: string[] = []
    const standardInput: string[] = []

    mocks.execFile.mockImplementation(
      (_command: string, args: string[], options: { input?: string }, callback: GitCallback) => {
        const joined = args.join(' ')
        if (options.input !== undefined) standardInput.push(options.input)
        if (args.includes('update-index') || args.includes('commit')) mutationCommands.push(joined)
        match(joined)
          .with('rev-parse --show-toplevel', () => callback(null, '/tmp/repo\n', ''))
          .with('rev-parse --is-inside-work-tree', () => callback(null, 'true\n', ''))
          .with('ls-files --unmerged', () => callback(null, '', ''))
          .with('--literal-pathspecs update-index --add --remove -z --stdin', () =>
            callback(null, '', ''),
          )
          .with(
            '--literal-pathspecs commit -m bulk selected --pathspec-from-file=- --pathspec-file-nul',
            () => callback(null, '[main abc1234] bulk selected\n', ''),
          )
          .with('rev-parse HEAD', () => callback(null, `${COMMIT_HASH}\n`, ''))
          .when(
            () => args.includes('status'),
            () => callback(null, '', ''),
          )
          .otherwise(() => callback(new Error(`Unexpected Git command: ${joined}`), '', ''))
      },
    )

    const result = await commitGit('/tmp/repo', {
      message: 'bulk selected',
      amend: false,
      paths,
    })

    expect(result).toMatchObject({ ok: true, commitHash: COMMIT_HASH })
    expect(mutationCommands).toEqual([
      '--literal-pathspecs update-index --add --remove -z --stdin',
      '--literal-pathspecs commit -m bulk selected --pathspec-from-file=- --pathspec-file-nul',
    ])
    expect(mocks.execFile).toHaveBeenCalledTimes(7)
    expect(standardInput).toHaveLength(2)
    expect(standardInput[0]).toBe(`${paths.join('\0')}\0`)
    expect(standardInput[1]).toBe(standardInput[0])
    expect(mutationCommands.some((command) => command.includes(paths[0] ?? 'missing'))).toBe(false)
  })
})
