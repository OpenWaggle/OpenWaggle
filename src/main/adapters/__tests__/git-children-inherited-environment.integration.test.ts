import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamGitOutput } from '../git/stream-git'
import {
  deleteSessionTurnCheckpointRefs,
  restoreSessionTurnCheckpointRefs,
} from '../git/turn-checkpoint-refs'
import { WorkspaceGitIgnoreFilter } from '../workspace-git-ignore-filter'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const STREAM_TIMEOUT_MS = 30_000

/*
 * Three places started Git on their own, with the app's whole environment. Started from a Git
 * hook of another repository, that environment names the other repository, and Git obeys it over
 * the folder the command runs in: these read, and wrote, there.
 */
describe('Git children under a GIT_DIR inherited from another repository', () => {
  let temporaryRoot = ''
  let repository = ''
  let other = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    other = path.join(temporaryRoot, 'other')
    await git(temporaryRoot, ['init', '-b', 'main', other])
    await fs.writeFile(path.join(other, 'theirs.txt'), 'theirs\n')
    await git(other, ['add', '.'])
    await git(other, ['-c', 'user.name=Other', '-c', 'user.email=o@o', 'commit', '-m', 'other'])
    await fs.writeFile(path.join(other, '.git', 'info', 'exclude'), 'old.txt\n')
    vi.stubEnv('GIT_DIR', path.join(other, '.git'))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Runs `read` with the inherited GIT_DIR out of the way, as the test's own Git needs. */
  async function outsideTheHook<Result>(read: () => Promise<Result>) {
    vi.unstubAllEnvs()
    return read()
  }

  it(
    'streams the output of the repository the command runs in',
    async () => {
      const pieces: Buffer[] = []

      const code = await streamGitOutput(
        repository,
        ['ls-files'],
        (chunk) => pieces.push(chunk),
        STREAM_TIMEOUT_MS,
      )

      expect(code).toBe(0)
      expect(Buffer.concat(pieces).toString('utf8')).toBe('old.txt\nsrc/e.txt\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "restores and deletes a Session's Turn checkpoint refs in its own repository",
    async () => {
      const objectId = await outsideTheHook(() => git(repository, ['rev-parse', 'HEAD']))
      const name = 'refs/openwaggle/turn-checkpoints/session-one/turn-one'
      vi.stubEnv('GIT_DIR', path.join(other, '.git'))

      await restoreSessionTurnCheckpointRefs(repository, [{ name, objectId }])
      const deleted = await deleteSessionTurnCheckpointRefs(repository, 'session-one')

      expect(deleted).toEqual([{ name, objectId }])
      await expect(
        outsideTheHook(() => git(other, ['for-each-ref', 'refs/openwaggle'])),
      ).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The other repository's info/exclude ignores old.txt; this one's ignores nothing.
  it(
    "answers the file watcher with the repository's own ignore rules",
    async () => {
      const filter = await WorkspaceGitIgnoreFilter.create(repository)

      expect(filter?.excludeFile).toBe(path.join(repository, '.git', 'info', 'exclude'))
      await expect(filter?.keepNotIgnored(['old.txt', 'src/e.txt'])).resolves.toEqual([
        'old.txt',
        'src/e.txt',
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
