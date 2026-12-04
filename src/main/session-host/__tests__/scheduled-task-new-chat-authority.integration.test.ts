import type { ScheduledTaskInput } from '@shared/types/scheduled-task'
import { describe, expect, it, vi } from 'vitest'
import {
  registerProjects,
  runSql,
  setUpPiDiscoveryFixture,
} from '../../adapters/pi/__tests__/pi-session-discovery.test-support'
import {
  agentTaskFixture,
  dispatched,
  readTask,
  storedRunsAs,
} from './scheduled-task-agent-created.test-support'
import { fire, scheduledTasks } from './scheduled-tasks.test-support'

/**
 * A Launch schedule with no project starts a new Chat each run, with the authority the schedule
 * carries, and gives no client profile or project-limited agent a Chat (ADR 0075, issue #577).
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

vi.mock('../scheduled-task-dispatch', async () =>
  (await import('./scheduled-task-agent-created.test-support')).fakeScheduledTaskDispatch(),
)

const fixture = setUpPiDiscoveryFixture(state)
const { agentSession } = agentTaskFixture(fixture)

const newChatEachRun = {
  name: 'Morning brief',
  prompt: 'Summarize the news.',
  enabled: true,
  schedule: { kind: 'daily', at: '08:00' },
  timeZone: 'UTC',
  target: { kind: 'launch', projectPath: null, archiveFinishedSessions: false },
} satisfies ScheduledTaskInput

const profileAuthority = {
  profileId: 'reporter',
  profileName: 'reporter',
  scope: { all: true },
  authorizationCeiling: 'yolo' as const,
  capabilities: [
    'schedules:read',
    'schedules:manage',
    'sessions:create',
    'sessions:start',
    'sessions:read',
  ] as const,
}

describe('who a new chat each run acts for', () => {
  it('runs an agent’s schedule with the access that agent had, and starts its Chat with it', async () => {
    await registerProjects([fixture.project])
    const { caller } = await agentSession('ask-for-approval')
    const created = await scheduledTasks({ operation: 'create', input: newChatEachRun }, caller)
    if (created.effect !== 'created') throw new Error(JSON.stringify(created))
    expect(created.task).toMatchObject({ projectPath: null, creator: { kind: 'session-agent' } })
    expect(
      JSON.parse((await storedRunsAs(created.task.id))?.authority_limits_json ?? ''),
    ).toMatchObject({ authorizationCeiling: 'ask-for-approval', scope: { all: true } })

    expect(await fire(created.task.id, Date.now(), 'run-now')).toBe('recorded')

    expect((await readTask(created.task.id)).runs[0]).toMatchObject({ status: 'started' })
    expect(dispatched.at(-1)).toMatchObject({
      caller: {
        callerId: 'local-user',
        profileAuthority: { authorizationCeiling: 'ask-for-approval', scope: { all: true } },
      },
      payload: {
        contract: 'session-lifecycle-v2',
        request: {
          command: { operation: 'launch', chat: {}, objective: 'Summarize the news.' },
        },
      },
    })
  })

  it('refuses it to an agent limited to one project', async () => {
    await registerProjects([fixture.project])
    const { caller } = await agentSession('yolo', { projectLimited: true })

    expect(
      await scheduledTasks({ operation: 'create', input: newChatEachRun }, caller),
    ).toMatchObject({
      effect: 'rejected',
      code: 'target_scope_denied',
      kind: 'authorization',
      message: NEW_CHAT_REFUSAL,
    })
  })

  it('refuses it to a client profile, even one that reaches every project', async () => {
    await runSql(
      (sql) => sql`
        INSERT INTO session_client_profiles (
          id, name, credential_verifier, capabilities_json, scope_json, authorization_ceiling,
          revoked_at, created_at, updated_at
        ) VALUES (
          ${profileAuthority.profileId}, ${profileAuthority.profileName}, ${'verifier'},
          ${JSON.stringify(profileAuthority.capabilities)}, ${JSON.stringify({ all: true })},
          ${'yolo'}, ${null}, ${1}, ${1}
        )
      `,
    )
    expect(
      await scheduledTasks(
        { operation: 'create', input: newChatEachRun },
        {
          callerId: 'profile:reporter',
          profileAuthority: {
            ...profileAuthority,
            capabilities: [...profileAuthority.capabilities],
          },
        },
      ),
    ).toMatchObject({
      effect: 'rejected',
      code: 'target_scope_denied',
      kind: 'authorization',
      message: NEW_CHAT_REFUSAL,
    })
  })
})

const NEW_CHAT_REFUSAL =
  'Only the person, or a Scheduled task acting for them, starts a new chat. This task would act for a client profile or for an agent limited to one project. Name projectPath to launch in a project instead, or ask the person to create the task.'
