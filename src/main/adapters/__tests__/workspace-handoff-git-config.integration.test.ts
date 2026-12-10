import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run-git'
import { applyTreeDelta } from '../git/workspace-handoff-git'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
const EXECUTABLE_MODE = 0o755
const OWNER_EXECUTE = 0o100

async function git(cwd: string, args: string[]) {
  const result = await runGit(cwd, args)
  if (result.code !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

/*
 * `git apply` reads the handoff patch as the files' real bytes under Git's a/ and b/. A person's
 * Git configuration can change what `git diff` writes: these cases set it in the repository.
 */
describe("a Workspace handoff under a person's Git configuration", () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-handoff-config-'))
    repository = path.join(temporaryRoot, 'repository')
    await fs.mkdir(path.join(repository, 'src'), { recursive: true })
    await git(repository, ['init', '-b', 'main'])
    await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
    await git(repository, ['config', 'user.email', 'test@openwaggle.local'])
    await fs.writeFile(at('src', 'e.txt'), 'one\n')
    await fs.writeFile(at('old.txt'), 'moved\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'initial'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Hands the repository's Workspace off to a new worktree, which it returns. */
  async function handOff(projectPath = repository) {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath,
      workingPath: repository,
      workspaceId: 'workspace-config',
    })
    const target = path.join(temporaryRoot, 'target')
    const created = await createGitWorktree(repository, {
      path: target,
      branch: 'ow/session-workspace-config',
      baseRef: seed.sourceHead,
    })
    expect(created.ok).toBe(true)
    await applyWorkspaceHandoffSeed({
      projectPath,
      workingPath: target,
      sourceHead: seed.sourceHead,
      snapshotRef: seed.snapshotRef,
    })
    return target
  }

  // `git apply` strips Git's a/ and b/; diff.noprefix dropped them ("e.txt: No such file").
  it(
    'carries an edit in a subfolder, a new file and a rename under diff.noprefix',
    async () => {
      await git(repository, ['config', 'diff.noprefix', 'true'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await fs.writeFile(at('new.txt'), 'new\n')
      await git(repository, ['mv', 'old.txt', 'renamed.txt'])

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
      await expect(fs.readFile(path.join(target, 'new.txt'), 'utf8')).resolves.toBe('new\n')
      await expect(fs.readFile(path.join(target, 'renamed.txt'), 'utf8')).resolves.toBe('moved\n')
      await expect(fs.access(path.join(target, 'old.txt'))).rejects.toThrow()
      await expect(git(target, ['status', '--porcelain'])).resolves.toBe(
        ['R  old.txt -> renamed.txt', ' M src/e.txt', '?? new.txt'].join('\n'),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A text conversion wrote its converted lines (-ONE +TWO) into the patch, which did not apply.
  it(
    'carries the real content of a file a textconv driver converts',
    async () => {
      await fs.writeFile(path.join(repository, '.git', 'info', 'attributes'), '*.txt diff=upper\n')
      await git(repository, ['config', 'diff.upper.textconv', 'tr a-z A-Z <'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // An external diff command wrote the patch instead of Git (here nothing): the handoff failed.
  it(
    'carries an edit when diff.external names a command',
    async () => {
      await git(repository, ['config', 'diff.external', 'true'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Windows has no executable bit to carry.
  it.skipIf(process.platform === 'win32')(
    'carries a binary file and a mode change',
    async () => {
      await fs.writeFile(at('data.bin'), Buffer.from([0, 1, 2, 255]))
      await fs.writeFile(at('run.sh'), 'echo run\n')
      await git(repository, ['add', '.'])
      await git(repository, ['commit', '-m', 'binary and script'])
      await fs.writeFile(at('data.bin'), Buffer.from([0, 9, 2, 255, 7]))
      await fs.chmod(at('run.sh'), EXECUTABLE_MODE)

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'data.bin'))).resolves.toEqual(
        Buffer.from([0, 9, 2, 255, 7]),
      )
      const { mode } = await fs.stat(path.join(target, 'run.sh'))
      expect(mode & OWNER_EXECUTE).toBe(OWNER_EXECUTE)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Colored, the patch had no line git apply reads, so it applied nothing (color.ui=always is fine).
  it(
    'carries an edit under color.diff=always',
    async () => {
      await git(repository, ['config', 'color.diff', 'always'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A project opened at src/ diffed only src/, relative to it: the apply looked for e.txt at the root.
  it(
    'carries the whole repository under diff.relative for a project opened at a subfolder',
    async () => {
      await git(repository, ['config', 'diff.relative', 'true'])
      await fs.writeFile(at('src', 'e.txt'), 'two\n')
      await fs.writeFile(at('old.txt'), 'edited\n')

      const target = await handOff(at('src'))

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('two\n')
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('edited\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Without context lines git apply refuses a hunk inside a file, so the handoff failed.
  it(
    'carries an edit inside a file under diff.context=0',
    async () => {
      await fs.writeFile(at('src', 'e.txt'), 'one\ntwo\nthree\n')
      await git(repository, ['commit', '--all', '-m', 'three lines'])
      await git(repository, ['config', 'diff.context', '0'])
      await fs.writeFile(at('src', 'e.txt'), 'one\nTWO\nthree\n')

      const target = await handOff()

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe(
        'one\nTWO\nthree\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * A handoff that moves a submodule's commit is refused before and after, since the target has no
   * submodule checkout; under diff.submodule=log the patch was a log git apply read as empty.
   */
  it(
    'moves a submodule’s gitlink in the index under diff.submodule=log',
    async () => {
      const library = path.join(temporaryRoot, 'library')
      const identity = ['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local']
      await git(temporaryRoot, ['init', '-b', 'main', library])
      await git(library, [...identity, 'commit', '--allow-empty', '-m', 'one'])
      await git(repository, [
        '-c',
        'protocol.file.allow=always',
        'submodule',
        'add',
        library,
        'lib',
      ])
      await git(repository, ['commit', '-m', 'add the submodule'])
      await git(at('lib'), [...identity, 'commit', '--allow-empty', '-m', 'two'])
      const moved = await git(at('lib'), ['rev-parse', 'HEAD'])
      await git(repository, ['add', 'lib'])
      const staged = await git(repository, ['write-tree'])
      await git(repository, ['config', 'diff.submodule', 'log'])
      const target = path.join(temporaryRoot, 'target')
      await git(repository, ['worktree', 'add', '--detach', target, 'HEAD'])

      await applyTreeDelta({
        projectPath: repository,
        workingPath: target,
        from: 'HEAD',
        to: staged,
        cached: true,
        operation: 'Submodule index patch',
      })

      await expect(git(target, ['ls-files', '--stage', 'lib'])).resolves.toContain(moved)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
