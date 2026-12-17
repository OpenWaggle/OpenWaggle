import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { turnCheckpointRef } from '@shared/utils/turn-checkpoint-ref'
import {
  parseTurnDiffFilesFromUnifiedDiff,
  splitUnifiedDiffIntoFileDiffs,
} from '@shared/utils/turn-diff-parse'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureWorktreeSnapshotForTests, turnDiffForTests } from '../turn-capture'

const execFileAsync = promisify(execFile)

let projectPath: string | null = null

async function git(args: readonly string[]) {
  if (!projectPath) throw new Error('Temporary Git repository is not initialized.')
  const result = await execFileAsync('git', args, { cwd: projectPath })
  return typeof result === 'string' ? result : (result.stdout ?? '')
}

async function createRepository() {
  projectPath = await mkdtemp(path.join(tmpdir(), 'openwaggle-turn-capture-'))
  await git(['init'])
  await git(['config', 'user.name', 'OpenWaggle Test'])
  await git(['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(projectPath, 'tracked.txt'), 'before\n')
  await writeFile(path.join(projectPath, '.gitignore'), 'ignored.log\n')
  await git(['add', '--all'])
  await git(['commit', '-m', 'Initial commit'])
  return projectPath
}

afterEach(async () => {
  vi.unstubAllEnvs()
  if (projectPath) await rm(projectPath, { recursive: true, force: true })
  projectPath = null
})

describe('turn checkpoint worktree snapshot', () => {
  it('includes untracked files (the common agent output) in the snapshot', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'brand-new.ts'), 'export const created = true\n')

    const snapshot = await captureWorktreeSnapshotForTests(repo)
    expect(snapshot).toBeTruthy()

    const diff = await git(['diff', 'HEAD', String(snapshot)])
    expect(diff).toContain('brand-new.ts')
    expect(diff).toContain('export const created = true')
  })

  // The snapshot named the whole tree as ":/", which this variable makes a literal file name:
  // staging failed and the Turn had no snapshot.
  it('snapshots the whole tree under GIT_LITERAL_PATHSPECS=1', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')
    vi.stubEnv('GIT_LITERAL_PATHSPECS', '1')

    const snapshot = await captureWorktreeSnapshotForTests(repo)
    vi.unstubAllEnvs()

    expect(snapshot).toBeTruthy()
    expect(await git(['diff', 'HEAD', String(snapshot)])).toContain('+after')
  })

  // A person whose Git refuses to guess an identity (user.useConfigOnly, none configured) cannot
  // write a commit as themselves: commit-tree failed and the Turn had no snapshot.
  it('snapshots as OpenWaggle, with its own dates, for a person with no Git identity', async () => {
    const repo = await createRepository()
    await git(['config', '--unset', 'user.name'])
    await git(['config', '--unset', 'user.email'])
    await git(['config', 'user.useConfigOnly', 'true'])
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')
    vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(repo, 'no-global-configuration'))
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('TZ', 'Asia/Tokyo')

    const snapshot = await captureWorktreeSnapshotForTests(repo)
    vi.unstubAllEnvs()

    expect(snapshot).toBeTruthy()
    const written = await git([
      ...['log', '-1', '--date=raw', '--format=%an <%ae> %ad / %cn <%ce> %cd'],
      String(snapshot),
    ])
    expect(written.trim()).toMatch(
      /^OpenWaggle <turn-checkpoint@openwaggle\.invalid> \d+ \+0000 \/ OpenWaggle <turn-checkpoint@openwaggle\.invalid> \d+ \+0000$/u,
    )
  })

  it('includes tracked modifications and deletions', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')

    const snapshot = await captureWorktreeSnapshotForTests(repo)
    const diff = await git(['diff', 'HEAD', String(snapshot)])
    expect(diff).toContain('tracked.txt')
    expect(diff).toContain('+after')
  })

  it('respects .gitignore (ignored files are not snapshotted)', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'ignored.log'), 'noise\n')
    await writeFile(path.join(repo, 'real.txt'), 'real\n')

    const snapshot = await captureWorktreeSnapshotForTests(repo)
    const diff = await git(['diff', 'HEAD', String(snapshot)])
    expect(diff).toContain('real.txt')
    expect(diff).not.toContain('ignored.log')
  })

  it('does not mutate the real index or working tree', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'brand-new.ts'), 'x\n')

    await captureWorktreeSnapshotForTests(repo)

    // brand-new.ts must still be untracked, and nothing staged.
    const status = await git(['status', '--porcelain=v1'])
    expect(status).toContain('?? brand-new.ts')
    const staged = await git(['diff', '--cached', '--name-only'])
    expect(staged.trim()).toBe('')
  })

  it('snapshots the working tree over staged changes', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'tracked.txt'), 'staged\n')
    await writeFile(path.join(repo, 'staged-then-removed.txt'), 'gone\n')
    await git(['add', '--all'])
    await rm(path.join(repo, 'staged-then-removed.txt'))
    await writeFile(path.join(repo, 'tracked.txt'), 'working tree\n')

    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const tracked = await git(['show', `${String(snapshot)}:tracked.txt`])
    expect(tracked).toBe('working tree\n')
    const files = await git(['ls-tree', '--name-only', String(snapshot)])
    expect(files).not.toContain('staged-then-removed.txt')
    // The real index still holds what the user staged.
    const staged = await git(['show', ':tracked.txt'])
    expect(staged).toBe('staged\n')
  })

  /*
   * The snapshot index is seeded from the real one. Building it from `read-tree HEAD` instead threw
   * away every cached stat, so `git add -A` re-hashed the whole worktree after every turn: about
   * 2.6 s of a 2.8 s settle gap in this repository. Starting from the real index also snapshots the
   * files the user tracks, as `git status` reports them, including one staged over `.gitignore`.
   */
  it('starts from the real index, so a force-added ignored file is snapshotted', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'ignored.log'), 'kept on purpose\n')
    await git(['add', '--force', 'ignored.log'])

    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await git(['diff', '--name-status', 'HEAD', String(snapshot)])
    expect(diff.trim()).toBe('A\tignored.log')
  })

  it('snapshots a linked worktree without touching its index', async () => {
    const repo = await createRepository()
    const linked = `${repo}-linked`
    await git(['worktree', 'add', '-b', 'linked', linked])
    try {
      await writeFile(path.join(linked, 'tracked.txt'), 'linked\n')
      await writeFile(path.join(linked, 'new.txt'), 'new\n')

      const snapshot = await captureWorktreeSnapshotForTests(linked)

      const diff = await execFileAsync('git', ['diff', '--name-status', 'HEAD', String(snapshot)], {
        cwd: linked,
      })
      const output = typeof diff === 'string' ? diff : (diff.stdout ?? '')
      expect(output.trim().split('\n').sort()).toEqual(['A\tnew.txt', 'M\ttracked.txt'])
      const status = await execFileAsync('git', ['status', '--porcelain=v1'], { cwd: linked })
      expect(typeof status === 'string' ? status : status.stdout).toContain('?? new.txt')
    } finally {
      await git(['worktree', 'remove', '--force', linked])
    }
  })

  it('returns null when the worktree matches HEAD', async () => {
    const repo = await createRepository()
    await expect(captureWorktreeSnapshotForTests(repo)).resolves.toBeNull()
  })

  it('anchors a snapshot under a reachable ref so it survives gc', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'brand-new.ts'), 'x\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)
    const ref = turnCheckpointRef('sess-1', 'run-1')
    await git(['update-ref', ref, String(snapshot)])

    await git(['gc', '--prune=now'])

    const resolved = await git(['rev-parse', '--verify', `${ref}^{commit}`])
    expect(resolved.trim()).toBe(String(snapshot))
  })
})

describe("a turn's changed files", () => {
  it("leave out the Session's own Pi session file and the folder that holds it", async () => {
    const repo = await createRepository()
    const sessions = path.join(repo, '.pi', 'sessions')
    await mkdir(sessions, { recursive: true })
    const own = path.join(sessions, '2026-10-09T10-41-32-337Z_own.jsonl')
    await writeFile(own, '{"type":"session"}\n')
    await writeFile(path.join(sessions, '2026-10-09T10-41-33-000Z_other.jsonl'), '{}\n')
    await writeFile(path.join(repo, 'agent-output.ts'), 'export const done = true\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(repo, null, snapshot, [own])

    expect(diff).toContain('agent-output.ts')
    expect(diff).not.toContain('.pi/sessions')
  })

  it('keep every file when the Pi session file is outside the project', async () => {
    const repo = await createRepository()
    await writeFile(path.join(repo, 'agent-output.ts'), 'export const done = true\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(repo, null, snapshot, [
      path.join(tmpdir(), 'elsewhere', 'x_own.jsonl'),
    ])

    expect(diff).toContain('agent-output.ts')
  })

  // A person's diff.noprefix drops Git's a/ and b/, and a Turn's patch then had no rows.
  it('are named under diff.noprefix', async () => {
    const repo = await createRepository()
    await git(['config', 'diff.noprefix', 'true'])
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')
    await writeFile(path.join(repo, 'agent-output.ts'), 'export const done = true\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(repo, null, snapshot, [])
    const named = (rows: readonly { readonly path: string; readonly additions: number }[]) =>
      rows.map((row) => [row.path, row.additions])

    const expected = [
      ['agent-output.ts', 1],
      ['tracked.txt', 1],
    ]
    expect(named(splitUnifiedDiffIntoFileDiffs(diff))).toEqual(expected)
    expect(named(parseTurnDiffFilesFromUnifiedDiff(diff))).toEqual(expected)
  })

  // Colored, no line of the stored patch started `diff --git `, so the Turn had no rows.
  it('are named and counted under color.diff=always', async () => {
    const repo = await createRepository()
    await git(['config', 'color.diff', 'always'])
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(repo, null, snapshot, [])

    expect(splitUnifiedDiffIntoFileDiffs(diff).map((row) => [row.path, row.additions])).toEqual([
      ['tracked.txt', 1],
    ])
    expect(diff).not.toContain('\u001b[')
  })

  // For a project opened at a subfolder Git wrote only that folder, its paths relative to it.
  it('are named from the repository root under diff.relative', async () => {
    const repo = await createRepository()
    await mkdir(path.join(repo, 'sub'))
    await writeFile(path.join(repo, 'sub', 's.txt'), 's\n')
    await git(['add', '--all'])
    await git(['commit', '-m', 'A subfolder'])
    await git(['config', 'diff.relative', 'true'])
    await writeFile(path.join(repo, 'tracked.txt'), 'after\n')
    await writeFile(path.join(repo, 'sub', 's.txt'), 'S\n')
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(path.join(repo, 'sub'), null, snapshot, [])

    expect(splitUnifiedDiffIntoFileDiffs(diff).map((row) => [row.path, row.additions])).toEqual([
      ['sub/s.txt', 1],
      ['tracked.txt', 1],
    ])
  })

  /*
   * Git wrote a moved submodule as a log with no `diff --git` line, so it had no row. Its row
   * counts no lines: its "Subproject commit" lines are no lines of a file (A-P2b).
   */
  it('list a submodule whose commit moved under diff.submodule=log', async () => {
    const repo = await createRepository()
    const library = path.join(repo, 'lib')
    await mkdir(library)
    const identity = ['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local']
    await execFileAsync('git', ['init', '--initial-branch=main'], { cwd: library })
    await execFileAsync('git', [...identity, 'commit', '--allow-empty', '-m', 'one'], {
      cwd: library,
    })
    await git(['add', '--all'])
    await git(['commit', '-m', 'A submodule'])
    await git(['config', 'diff.submodule', 'log'])
    await execFileAsync('git', [...identity, 'commit', '--allow-empty', '-m', 'two'], {
      cwd: library,
    })
    const snapshot = await captureWorktreeSnapshotForTests(repo)

    const diff = await turnDiffForTests(repo, null, snapshot, [])

    expect(splitUnifiedDiffIntoFileDiffs(diff).map((row) => [row.path, row.additions])).toEqual([
      ['lib', 0],
    ])
  })
})
