import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { git } from '../../adapters/git/__tests__/parallel-waggle-git.test-support'
import type { HiveToolResult } from './chat-hive-tool-results'
import {
  createProjectSession,
  isWorkerOf,
  run,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/**
 * `worktrees_list` as an agent calls it: the Run's own `hive` tool, through the Session tool
 * gateway and the Host's query path (#760).
 */

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const hiveHost = setUpChatHiveHost(state)

/** The opened project: a repository with one linked worktree, on `feature`. */
async function projectWithWorktree() {
  const project = path.join(hiveHost.host.root, 'projects', 'site')
  const worktree = path.join(hiveHost.host.root, 'worktrees', 'feature')
  await fs.mkdir(project, { recursive: true })
  await git(project, ['init', '--quiet', '-b', 'main'])
  await git(project, ['config', 'user.name', 'Tester'])
  await git(project, ['config', 'user.email', 'tester@example.com'])
  await git(project, ['commit', '--quiet', '--allow-empty', '-m', 'first'])
  await git(project, ['worktree', 'add', '--quiet', '-b', 'feature', worktree])
  const { SettingsService } = await import('../../services/settings-service')
  await run(
    Effect.flatMap(SettingsService, (settings) => settings.update({ projectPath: project })),
  )
  return project
}

describe('The Hive tool lists worktrees', () => {
  it("answers a Queen with its project's worktrees and refuses its Worker", async () => {
    const project = await projectWithWorktree()
    const queenId = await createProjectSession(project)
    const queenLists = Promise.withResolvers<HiveToolResult[]>()
    const workerList = Promise.withResolvers<HiveToolResult>()

    await hiveHost.asPerson(startPayload(queenId, 'Clean up the worktrees.'), async (turn) => {
      if (turn.sessionId === queenId && !turn.intent.hiveWake) {
        queenLists.resolve([
          await turn.hive({ action: 'worktrees_list' }),
          await turn.hive({ action: 'worktrees_list', projectPath: project }),
        ])
        await turn.hive({ action: 'spawn', objective: 'List the worktrees.' })
        return 'Listed.'
      }
      if (await isWorkerOf(turn.sessionId, queenId)) {
        workerList.resolve(await turn.hive({ action: 'worktrees_list' }))
      }
      return 'Done.'
    })

    for (const listed of await queenLists.promise) {
      expect(listed).toMatchObject({
        isError: false,
        details: {
          response: {
            outcome: {
              operation: 'worktrees-list',
              projectPath: project,
              worktrees: [{ branch: 'feature', sessions: [] }],
              problems: [],
            },
          },
        },
      })
    }
    const refused = await workerList.promise
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('target_scope_denied')
  })
})
