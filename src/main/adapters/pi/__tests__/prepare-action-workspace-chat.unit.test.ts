import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import type { WorkspacePreparationServiceShape } from '../../../ports/workspace-preparation-service'

const mocks = vi.hoisted(() => ({ birth: vi.fn() }))
vi.mock('../agent-kernel/session-worktree-birth', () => ({
  ensureSessionWorktreeProjectPath: mocks.birth,
}))

import { prepareActionWorkspace } from '../prepare-action-workspace'

describe('the action workspace of a Chat (ADR 0075)', () => {
  let chatFolder = ''
  afterEach(async () => {
    await rm(chatFolder, { recursive: true, force: true })
  })

  it('runs in the Chat folder, with no worktree, setup or prepared environment', async () => {
    chatFolder = await mkdtemp(join(tmpdir(), 'chat-folder-'))
    const preparation = fromPartial<WorkspacePreparationServiceShape>({
      read: vi.fn(),
      requireSetup: vi.fn(),
      environment: vi.fn(),
    })

    const result = await Effect.runPromise(
      prepareActionWorkspace(
        fromPartial<AgentKernelRunInput>({
          session: {
            id: SessionId('chat'),
            projectPath: null,
            chatFolderPath: chatFolder,
            environmentMode: 'local',
          },
          signal: new AbortController().signal,
        }),
        { workspaces: { getBound: vi.fn() }, preparation },
      ),
    )

    expect(result).toEqual({
      projectPath: chatFolder,
      executionPath: chatFolder,
      preparedEnvironment: {},
    })
    expect(mocks.birth).not.toHaveBeenCalled()
    expect(preparation.environment).not.toHaveBeenCalled()
  })
})
