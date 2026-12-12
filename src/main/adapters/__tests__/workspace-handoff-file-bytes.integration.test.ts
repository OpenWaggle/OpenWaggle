import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const EXECUTABLE_BITS = 0o111

/*
 * The target got each changed file as a checkout of the snapshot writes it, which is not always
 * what the source held: CRLF line endings became LF under text=auto, an expanded $Id$ named
 * another object, a filter that only cleans left its cleaned output on disk.
 */
describe("the bytes of a Workspace handoff's changed and new files", () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const bytes = (checkout: string, file: string) =>
    fs.readFile(path.join(checkout, file)).then((content) => content.toString('hex'))

  async function commitAttributes(rules: string) {
    await fs.writeFile(at('.gitattributes'), rules)
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'attributes'])
  }

  /** Expects each file in `checkout` byte for byte as the source has it, with the same status. */
  async function expectSourceBytes(checkout: string, files: readonly string[]) {
    for (const file of files) {
      await expect(bytes(checkout, file)).resolves.toBe(await bytes(repository, file))
    }
    await expect(statusOf(checkout)).resolves.toBe(await statusOf(repository))
  }

  it(
    'keeps CRLF line endings under text=auto, in an edited file and in a new one',
    async () => {
      await commitAttributes('* text=auto\n')
      await fs.writeFile(at('src', 'e.txt'), 'one\r\ntwo\r\n')
      await fs.writeFile(at('new.txt'), 'x\r\ny\r\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectSourceBytes(target, ['src/e.txt', 'new.txt'])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps an expanded $Id$ as the source holds it',
    async () => {
      await fs.writeFile(at('a.c'), '/* $Id$ */\n')
      await commitAttributes('*.c ident\n')
      await fs.rm(at('a.c'))
      await git(repository, ['checkout', 'a.c'])
      await expect(fs.readFile(at('a.c'), 'utf8')).resolves.toMatch(/\$Id: [0-9a-f]{40} \$/u)
      await fs.appendFile(at('a.c'), 'int x;\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectSourceBytes(target, ['a.c'])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a file as it is where its filter only cleans, with its permissions',
    async () => {
      await git(repository, ['config', 'filter.upper.clean', 'tr a-z A-Z'])
      await commitAttributes('*.up filter=upper\n')
      await fs.writeFile(at('run.up'), 'hello\n', { mode: 0o755 })

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expectSourceBytes(target, ['run.up'])
      const { mode } = await fs.stat(path.join(target, 'run.up'))
      expect(mode & EXECUTABLE_BITS).toBe(EXECUTABLE_BITS)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A deferred apply runs after the source moved on: the bytes come from the snapshot.
  it(
    'writes the bytes the source had when it was captured, not the ones it has at the apply',
    async () => {
      await commitAttributes('* text=auto\n')
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await fs.writeFile(at('src', 'e.txt'), 'one\r\ntwo\r\n')
      await fs.writeFile(at('new.txt'), 'x\r\ny\r\n')
      const source = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'bytes-source',
      })
      await fs.writeFile(at('src', 'e.txt'), 'later\n')
      await fs.rm(at('new.txt'))

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe(
        'one\r\ntwo\r\n',
      )
      await expect(fs.readFile(path.join(target, 'new.txt'), 'utf8')).resolves.toBe('x\r\ny\r\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    "keeps the bytes of a submodule's own edited file",
    async () => {
      const { folder } = await addSubmodule({ temporaryRoot, repository })
      await fs.writeFile(path.join(folder, '.gitattributes'), '*.txt text eol=crlf\n')
      await git(folder, ['add', '.'])
      await gitAsTester(folder, ['commit', '-m', 'line endings'])
      await git(repository, ['commit', '--all', '-m', 'move the submodule'])
      // A checkout writes lib.txt with CRLF; the source still holds it, edited, with LF.
      await fs.writeFile(path.join(folder, 'lib.txt'), 'one\ntwo\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(target, 'lib', 'lib.txt'), 'utf8')).resolves.toBe(
        'one\ntwo\n',
      )
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe(await statusOf(folder))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
