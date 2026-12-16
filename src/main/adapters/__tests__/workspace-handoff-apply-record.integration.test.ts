import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import { readProcessStart } from '../../services/git/process-start'
import {
  anotherStartThan,
  SYSTEM_START_SHAPE,
} from '../../services/git/__tests__/process-start.test-support'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createHandoffRepository,
  everythingIn,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'
import {
  RECORD,
  recordIn,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

const RECORD_SUBJECT = 'openwaggle-workspace-handoff-apply'

/*
 * The record an apply keeps in its checkout while it runs is what a later handoff takes an
 * interrupted apply back from. These are the records it cannot simply take back from.
 */
describe('the record of a Workspace handoff apply that never finished', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
    await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** An apply into the target that the app quit in the middle of: after its files, unless said. */
  async function interruptedHandoff(step = 'Workspace handoff worktree patch') {
    const app = await startApp()
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'recorded',
    })
    const handoff = { projectPath: repository, workingPath: target, ...seed }
    await stoppedAfter(step, () => app.apply(handoff))
    return handoff
  }

  /** Puts another message on the record: the same commit otherwise, tree and parents. */
  async function rewriteRecord(message: (recorded: string) => string) {
    const commit = await git(target, ['cat-file', 'commit', RECORD])
    const tree = /^tree (?<object>\S+)$/mu.exec(commit)?.groups?.object ?? ''
    const parents = [...commit.matchAll(/^parent (?<object>\S+)$/gmu)].flatMap((parent) =>
      parent.groups?.object ? ['-p', parent.groups.object] : [],
    )
    const recorded = commit.slice(commit.indexOf('\n\n') + '\n\n'.length + RECORD_SUBJECT.length)
    const rewritten = await gitAsTester(target, [
      ...['commit-tree', tree, ...parents],
      ...['-m', `${RECORD_SUBJECT}\n\n${message(recorded)}`],
    ])
    await git(target, ['update-ref', RECORD, rewritten])
  }

  const asALaterVersionWroteIt = () => rewriteRecord(() => '{"version":2,"steps":[]}')

  it(
    'refuses a record it cannot read with what to do, and goes on once the person has done it',
    async () => {
      const handoff = await interruptedHandoff()
      await asALaterVersionWroteIt()
      const halfWritten = await everythingIn(target)

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        `A handoff into ${await workspaceFolderName(target)} was not finished, and this version of OpenWaggle cannot read what it recorded, so it cannot put the Workspace back. Look at the Workspace with "git status", commit or discard what it holds, and hand off again. To keep the Workspace as it is, drop the record: git -C "${target}" update-ref -d ${RECORD}`,
      )
      await expect(everythingIn(target)).resolves.toEqual(halfWritten)

      // The person discards what the apply left.
      await git(target, ['reset', '--hard', '--quiet'])
      await git(target, ['clean', '--force', '-d', '--quiet'])
      await app.apply(handoff)

      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'drops a record it cannot read once the person has committed in the checkout',
    async () => {
      const handoff = await interruptedHandoff()
      await asALaterVersionWroteIt()
      await git(target, ['add', '--all'])
      await gitAsTester(target, ['commit', '-m', 'mine'])

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        'Target Workspace history changed before the handoff state was applied.',
      )

      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'lets the person drop a record it cannot read with the command the refusal gives',
    async () => {
      // Only the index is written: the checkout is neither as it was nor what the handoff brings.
      await git(repository, ['add', 'new.txt'])
      const handoff = await interruptedHandoff('Workspace handoff index patch')
      await asALaterVersionWroteIt()
      const app = await startApp()
      const refusal = await app.apply(handoff).then(
        () => '',
        (error: unknown) => String(error),
      )
      const command = /drop the record: git -C "(?<folder>[^"]+)" (?<rest>.+)$/u.exec(refusal)

      await git(command?.groups?.folder ?? '', (command?.groups?.rest ?? '').split(' '))

      // The Workspace stays as it is, and is refused like every Workspace that is not clean.
      await expect(recordIn(target)).resolves.toBe('')
      await expect(app.apply(handoff)).rejects.toThrow(
        'Target Workspace became dirty before the handoff state was applied.',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /** Puts another writer on the record, as another OpenWaggle process would have written it. */
  const writtenBy = (writer: {
    readonly pid: number
    readonly started: number
    readonly systemStart?: string
  }) => rewriteRecord((recorded) => JSON.stringify({ ...Object(JSON.parse(recorded)), writer }))

  it(
    'names the process that writes it, and when that process started',
    async () => {
      const startedBy = Date.now()
      await interruptedHandoff()
      let writer: unknown
      await rewriteRecord((recorded) => {
        writer = Reflect.get(Object(JSON.parse(recorded)), 'writer')
        return recorded
      })

      const systemStart = await readProcessStart(process.pid)
      expect(systemStart).toMatch(SYSTEM_START_SHAPE)
      expect(writer).toEqual({ pid: process.pid, started: expect.any(Number), systemStart })
      expect(Reflect.get(Object(writer), 'started')).toBeLessThanOrEqual(startedBy)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // An installed OpenWaggle and one run from a checkout each have a Session Host of their own.
  it(
    'does not take back an apply another OpenWaggle process is still writing',
    async () => {
      const handoff = await interruptedHandoff()
      // The process that started this one is running, and is not this one.
      await writtenBy({
        pid: process.ppid,
        started: Date.now(),
        systemStart: (await readProcessStart(process.ppid)) ?? '',
      })
      const halfWritten = await everythingIn(target)

      const app = await startApp()
      const refusal = await app.apply(handoff).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )

      expect(refusal).toBe(
        `Another OpenWaggle process (number ${String(process.ppid)}) is writing a handoff into ${await workspaceFolderName(target)}. Hand off again when it has finished.`,
      )
      await expect(everythingIn(target)).resolves.toEqual(halfWritten)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * The writer's own time of its start and the machine's are both by the wall clock. One that was
   * set forward since the writer started puts the writer before the machine's start, and its
   * apply was taken back while it wrote. The system's word on the start does not move.
   */
  it(
    'leaves an apply whose running writer the wall clock puts before the machine’s start',
    async () => {
      const handoff = await interruptedHandoff()
      await writtenBy({
        pid: process.ppid,
        started: 1,
        systemStart: (await readProcessStart(process.ppid)) ?? '',
      })
      const halfWritten = await everythingIn(target)

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        `Another OpenWaggle process (number ${String(process.ppid)}) is writing a handoff into ${await workspaceFolderName(target)}. Hand off again when it has finished.`,
      )
      await expect(everythingIn(target)).resolves.toEqual(halfWritten)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // As an older version wrote it, or one on a system that cannot be asked when a process started.
  it(
    'goes by the number alone for a record without a start time, and says what that means',
    async () => {
      const handoff = await interruptedHandoff()
      await writtenBy({ pid: process.ppid, started: Date.now() })

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(
        `Another OpenWaggle process (number ${String(process.ppid)}) is writing a handoff into ${await workspaceFolderName(target)}. Hand off again when it has finished. If the OpenWaggle that began it has stopped and its number went to another program, the handoff is taken back once that program ends.`,
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    [
      'has ended',
      () => ({ pid: spawnSync(process.execPath, ['--version']).pid, started: Date.now() }),
    ],
    ['started before the machine did', () => ({ pid: process.ppid, started: 1 })],
    [
      // A running process has the number, and it started at another time than the writer did.
      'has ended and whose number another program has now',
      async () => ({
        pid: process.ppid,
        started: Date.now(),
        systemStart: anotherStartThan(await readProcessStart(process.ppid)),
      }),
    ],
  ])(
    'takes back an apply whose process %s',
    async (_why, writer) => {
      const before = await everythingIn(target)
      const handoff = await interruptedHandoff()
      await writtenBy(await writer())

      const app = await startApp()
      await app.capture({
        projectPath: repository,
        workingPath: target,
        workspaceId: 'after-another-process',
        incoming: handoff.snapshotRef,
      })

      await expect(everythingIn(target)).resolves.toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git leaves `index.lock` behind when it is killed while it writes the index.
  it(
    'names the lock file a stopped Git left, leaves it, and applies once the person deleted it',
    async () => {
      await git(repository, ['add', 'new.txt'])
      const lock = await git(target, [
        'rev-parse',
        '--path-format=absolute',
        '--git-path',
        'index.lock',
      ])
      await fs.writeFile(lock, '')
      const app = await startApp()
      const handoff = {
        projectPath: repository,
        workingPath: target,
        ...(await app.capture({
          projectPath: repository,
          workingPath: repository,
          workspaceId: 'locked',
        })),
      }

      await expect(app.apply(handoff)).rejects.toThrow(
        `Git's lock file ${lock} is in the way: a Git command is running in that checkout, or one was stopped while it held the lock. Once no Git runs there, delete that file and hand off again.`,
      )
      await expect(fs.readFile(lock, 'utf8')).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')

      await fs.rm(lock)
      await app.apply(handoff)
      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
