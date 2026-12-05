import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import type { WorkspacePreparationServiceShape } from '../../../ports/workspace-preparation-service'

const mocks = vi.hoisted(() => ({ birth: vi.fn() }))
vi.mock('../agent-kernel/session-worktree-birth', () => ({
  ensureSessionWorktreeProjectPath: mocks.birth,
}))

import { prepareActionWorkspace } from '../prepare-action-workspace'

describe('the action workspace of a Chat (ADR 0076)', () => {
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

  it('fails the Run, not the Host, for a Session with no project and no Chat folder', async () => {
    const exit = await Effect.runPromiseExit(
      prepareActionWorkspace(
        fromPartial<AgentKernelRunInput>({
          session: { id: SessionId('cutover'), projectPath: null, environmentMode: 'local' },
          signal: new AbortController().signal,
        }),
        { workspaces: { getBound: vi.fn() }, preparation: fromPartial({}) },
      ),
    )

    // A typed failure ends the Run with its message; a defect drained the whole Session Host.
    expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause) && !Cause.hasDies(exit.cause)).toBe(
      true,
    )
  })
})
