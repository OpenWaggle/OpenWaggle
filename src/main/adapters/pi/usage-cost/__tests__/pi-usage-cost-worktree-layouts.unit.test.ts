import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { knownWorktreeLayouts } from '../../pi-session-project-paths'
import { createPiUsageCostScanner } from '../pi-usage-cost-scanner'

/** Sessions whose worktree folders are all gone, under the layouts of a made-up home. */
async function scanRemovedWorktrees(
  home: string,
  sessionsRoot: string,
  cwds: readonly string[],
  knownProjects: readonly string[],
) {
  const folder = path.join(sessionsRoot, '--sessions--')
  await mkdir(folder, { recursive: true })
  await Promise.all(
    cwds.map((cwd, index) =>
      writeFile(
        path.join(folder, `${index}.jsonl`),
        `${JSON.stringify({ type: 'session', id: `s${index}`, cwd, timestamp: '2026-10-14T08:00:00.000Z' })}\n`,
        'utf8',
      ),
    ),
  )
  const scanner = createPiUsageCostScanner({
    sessionsRoot,
    costEstimator: () => null,
    temporaryRoots: [],
    worktreeLayouts: knownWorktreeLayouts(home),
  })
  const { sessions } = await scanner.collectSessions({ rangeStartMs: null, knownProjects })
  return new Map(sessions.map((session) => [session.cwd, session.resolvedProjectPath]))
}

describe('a removed worktree whose folder layout names its repository', () => {
  let tempDir: string | null = null

  afterEach(async () => {
    if (tempDir !== null) await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  })

  it('counts toward the only project with that folder name', async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-layouts-'))
    const home = path.join(tempDir, 'home')
    const alpha = '/Users/dev/Projects/alpha'
    const openWaggle = path.join(home, '.openwaggle', 'worktrees', 'alpha', '7f0bcf65')
    const herdr = path.join(home, '.herdr', 'worktrees', 'alpha', 'feat-login')
    const codex = path.join(home, '.codex', 'worktrees', '4cae', 'alpha')
    const projectOf = await scanRemovedWorktrees(
      home,
      path.join(tempDir, 'sessions'),
      [openWaggle, herdr, path.join(codex, 'packages', 'app')],
      [alpha],
    )
    expect(projectOf.get(openWaggle)).toBe(alpha)
    expect(projectOf.get(herdr)).toBe(alpha)
    expect(projectOf.get(path.join(codex, 'packages', 'app'))).toBe(alpha)
  })

  it('stays on its own when two projects share the name, or none has it', async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-layouts-'))
    const home = path.join(tempDir, 'home')
    const shared = path.join(home, '.herdr', 'worktrees', 'site', 'fix-nav')
    const unknown = path.join(home, '.openwaggle', 'worktrees', 'beta', '01a0b5c9')
    // The root's own folders are not a worktree: nothing below names a repository.
    const rootFolder = path.join(home, '.herdr', 'worktrees', 'alpha')
    const projectOf = await scanRemovedWorktrees(
      home,
      path.join(tempDir, 'sessions'),
      [shared, unknown, rootFolder],
      ['/Users/dev/work/site', '/Users/dev/personal/site', '/Users/dev/Projects/alpha'],
    )
    expect(projectOf.get(shared)).toBeNull()
    expect(projectOf.get(unknown)).toBeNull()
    expect(projectOf.get(rootFolder)).toBeNull()
  })
})
