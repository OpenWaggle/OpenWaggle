import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  registerProjects,
  run,
  runSql,
  setUpPiDiscoveryFixture,
} from '../../adapters/pi/__tests__/pi-session-discovery.test-support'
import { createIdleSession, heartbeatInput, scheduledTasks } from './scheduled-tasks.test-support'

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

const fixture = setUpPiDiscoveryFixture(state)
const FIRED_AT = 1_900_000_000_000

/** A started firing of `taskId` whose Session Run is `session-run`, fired at `FIRED_AT`. */
function startedFiring(taskId: string, sessionId: string, id: string) {
  return runSql((sql) =>
    sql`INSERT INTO scheduled_task_runs (
        id, task_id, task_name, trigger, nominal_at, fired_at, missed_count, status,
        idempotency_key, caller_id, session_id, run_id
      ) VALUES (
        ${id}, ${taskId}, 'Watch CI', 'run-now', ${FIRED_AT}, ${FIRED_AT}, 0, 'started',
        ${`key-${id}`}, 'gui:local-user', ${sessionId}, 'session-run'
      )`.pipe(Effect.asVoid),
  )
}

async function runOfSessionRun(sessionRunId: string) {
  const { ScheduledTaskRepository } = await import('../../ports/scheduled-task-repository')
  return run(
    Effect.flatMap(ScheduledTaskRepository, (repository) =>
      repository.runOfSessionRun(sessionRunId),
    ),
  )
}

describe('the firing of a Session Run', () => {
  it('is the same one every time when two firings tie on their millisecond: the later id', async () => {
    await registerProjects([fixture.project])
    const sessionId = await createIdleSession(fixture.project)
    const created = await scheduledTasks({
      operation: 'create',
      input: heartbeatInput(sessionId),
    })
    if (created.effect !== 'created') throw new Error(JSON.stringify(created))
    // Inserted first, so a query without a tiebreak meets it first.
    await startedFiring(created.task.id, sessionId, 'firing-a')
    await startedFiring(created.task.id, sessionId, 'firing-b')

    await expect(runOfSessionRun('session-run')).resolves.toMatchObject({ id: 'firing-b' })
  })
})
