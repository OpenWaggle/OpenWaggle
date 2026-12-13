import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadProjectConfigStrict } from '../../config/project-config'
import { SettingsService } from '../../services/settings-service'
import {
  getProjectPreferencesOperation,
  setProjectPreferencesOperation,
} from '../project-preferences-operation'

const execFileAsync = promisify(execFile)
const IDENTITY = [
  '-c',
  'user.name=OpenWaggle Test',
  '-c',
  'user.email=test@openwaggle.invalid',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'init.defaultBranch=main',
]

async function git(cwd: string, ...args: string[]) {
  await execFileAsync('git', [...IDENTITY, '-C', cwd, ...args])
}

const settingsService = {
  get: () => Effect.succeed(DEFAULT_SETTINGS),
  update: () => Effect.succeed(undefined),
  initialize: () => Effect.succeed(undefined),
  flushForTests: () => Effect.succeed(undefined),
}

const run = <A>(effect: Effect.Effect<A, unknown, SettingsService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(SettingsService, settingsService)))

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  )

const settingsFile = (folder: string) => join(folder, '.openwaggle', 'settings.json')

/**
 * The shared default is part of the project folder's `.openwaggle/settings.json`, the same file
 * its `providers` scope and authorization mode come from, so Settings, the writer and the Host's
 * Session start all read the value that was saved (ADR 0074).
 */
describe('a shared default model is saved where the project reads it', () => {
  let root: string
  let main: string

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(os.tmpdir(), 'openwaggle-shared-default-')))
    main = join(root, 'repo')
    await mkdir(join(main, 'packages', 'app'), { recursive: true })
    await git(main, 'init', '-q')
    await writeFile(join(main, 'packages', 'app', 'README.md'), 'app\n')
    await git(main, 'add', '-A')
    await git(main, 'commit', '-qm', 'initial')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function expectSavedWhereRead(projectPath: string) {
    await run(setProjectPreferencesOperation(projectPath, { sharedDefaultModel: 'anthropic/one' }))

    // Settings shows it,
    await expect(run(getProjectPreferencesOperation(projectPath))).resolves.toEqual({
      sharedDefaultModel: 'anthropic/one',
    })
    // and the Host's Session start, which reads the project's file strictly, applies it.
    await expect(loadProjectConfigStrict(projectPath)).resolves.toMatchObject({
      defaultModel: 'anthropic/one',
    })
  }

  it('keeps a monorepo package opened on its own apart from the repository root', async () => {
    const pkg = join(main, 'packages', 'app')

    await expectSavedWhereRead(pkg)

    expect(await exists(settingsFile(main))).toBe(false)
  })

  it('saves a project opened at a linked worktree in that worktree, as its providers are read', async () => {
    const worktree = join(root, 'repo-wt')
    await git(main, 'worktree', 'add', '-q', '-b', 'feature', worktree)

    await expectSavedWhereRead(worktree)

    expect(await exists(settingsFile(main))).toBe(false)
  })
})
