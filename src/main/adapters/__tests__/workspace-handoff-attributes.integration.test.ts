import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * A handoff that changes a .gitattributes wrote its other files under the attributes the target
 * had before: a new file missed its filter, its line endings or its encoding, and an edited one
 * kept the form of a rule that was gone, which the check after apply then refused.
 */
describe('a Workspace handoff that changes .gitattributes', () => {
  let temporaryRoot = ''
  let repository = ''
  const at = (...names: string[]) => path.join(repository, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Hands off to a new worktree and expects `file` there byte for byte, with the same status. */
  async function expectCarried(file: string) {
    const target = await handOffToNewWorktree({ temporaryRoot, repository })
    const [source, carried] = await Promise.all([
      fs.readFile(at(file)),
      fs.readFile(path.join(target, file)),
    ])
    expect(carried.toString('hex')).toBe(source.toString('hex'))
    await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    return target
  }

  /** `a.dos` is committed under `*.dos eol=crlf`: LF in the repository, CRLF in the files. */
  async function commitUnderCrlfRule() {
    await fs.writeFile(at('.gitattributes'), '*.dos eol=crlf\n')
    await fs.writeFile(at('a.dos'), 'a\r\nb\r\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'a file under eol=crlf'])
  }

  it(
    'runs a new filter rule on a new file',
    async () => {
      await git(repository, ['config', 'filter.upper.clean', 'tr a-z A-Z'])
      await git(repository, ['config', 'filter.upper.smudge', 'tr A-Z a-z'])
      await fs.writeFile(at('.gitattributes'), '*.up filter=upper\n')
      await fs.writeFile(at('new.up'), 'hello\n')

      await expectCarried('new.up')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'writes a new file with the line endings of a new eol=crlf rule',
    async () => {
      await fs.writeFile(at('.gitattributes'), '*.dos eol=crlf\n')
      await fs.writeFile(at('new.dos'), 'a\r\nb\r\n')

      await expectCarried('new.dos')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'writes a new file in the encoding of a new working-tree-encoding rule',
    async () => {
      await fs.writeFile(at('.gitattributes'), '*.u16 working-tree-encoding=UTF-16LE\n')
      await fs.writeFile(at('new.u16'), Buffer.from('hello\n', 'utf16le'))

      await expectCarried('new.u16')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    ['emptied', 'a\nb\nc\n', () => fs.writeFile(at('.gitattributes'), '')],
    ['deleted', 'a\r\nb\r\nc\r\n', () => fs.rm(at('.gitattributes'))],
  ])(
    'carries an edited file whose eol=crlf rule is gone, with .gitattributes %s',
    async (_how, edited, removeRule) => {
      await commitUnderCrlfRule()
      await removeRule()
      await fs.writeFile(at('a.dos'), edited)

      await expectCarried('a.dos')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The rollback writes the file back under the rule it brings back.
  it(
    'rolls back to the file as the rule that comes back writes it',
    async () => {
      await commitUnderCrlfRule()
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await fs.writeFile(at('.gitattributes'), '')
      await fs.writeFile(at('a.dos'), 'a\nb\nc\n')
      const capture = (workingPath: string, workspaceId: string) =>
        captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
      const source = await capture(repository, 'attributes-source')
      const before = await capture(target, 'attributes-target')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })
      await expect(fs.readFile(path.join(target, 'a.dos'), 'utf8')).resolves.toBe('a\nb\nc\n')

      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: before.snapshotRef,
      })

      await expect(fs.readFile(path.join(target, 'a.dos'), 'utf8')).resolves.toBe('a\r\nb\r\n')
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
