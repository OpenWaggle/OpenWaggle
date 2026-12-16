import {
  SCHEDULED_TASKS_CONTRACT_VERSION,
  type ScheduledTasksCommand,
  type TaskSchedule,
} from '@shared/types/scheduled-task'
import { eventually, type ScriptedAgent, type setUpChatHiveHost } from './chat-hive.test-harness'

const HALF_A_DAY_MS = 12 * 60 * 60 * 1000
/** Where `HH:MM` sits in an ISO 8601 timestamp, which is in UTC. */
const ISO_HOURS_AND_MINUTES = [11, 16] as const

/**
 * A daily schedule, in UTC, at the time of day half a day from now. A fixed time such as 08:00
 * fails a test that runs in the five minutes before it: the task's firings are jittered by up to
 * ±5 minutes, so it can be due as soon as it is created, the scheduler fires it itself, and a
 * run-now sent meanwhile is refused as already running.
 */
export function dailyFarFromNow() {
  const at = new Date(Date.now() + HALF_A_DAY_MS).toISOString().slice(...ISO_HOURS_AND_MINUTES)
  return { kind: 'daily', at } satisfies TaskSchedule
}

/** Scheduled task commands from the person, and the waits a test of their runs needs. */
export function chatScheduledTasks(chatHive: ReturnType<typeof setUpChatHiveHost>) {
  let requests = 0

  /** One `scheduled-tasks-v1` command from the person, as the app's Scheduled panel sends it. */
  async function schedules(command: ScheduledTasksCommand, agent: ScriptedAgent) {
    requests += 1
    const result = await chatHive.asPerson(
      {
        contract: 'scheduled-tasks-v1',
        request: {
          contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
          requestId: `schedules-${String(requests)}`,
          ...(command.operation === 'create'
            ? { idempotencyKey: `create-${String(requests)}` }
            : {}),
          command,
        },
      },
      agent,
    )
    if (result.contract !== 'scheduled-tasks-v1') throw new Error('Unexpected contract.')
    return result.response.outcome
  }

  async function createdTask(command: ScheduledTasksCommand, agent: ScriptedAgent) {
    const outcome = await schedules(command, agent)
    if (outcome.effect !== 'created') throw new Error(JSON.stringify(outcome))
    return outcome.task
  }

  async function runsOf(taskId: string, agent: ScriptedAgent) {
    const outcome = await schedules({ operation: 'read', taskId }, agent)
    if (outcome.effect !== 'read') throw new Error(JSON.stringify(outcome))
    return outcome.runs
  }

  /** Records each Run's Session, prompt and working folder, and ends it at once. */
  function recordingAgent() {
    const turns: { sessionId: string; text: string; workingPath: string }[] = []
    const agent: ScriptedAgent = async (turn) => {
      turns.push({
        sessionId: String(turn.sessionId),
        text: turn.intent.text,
        workingPath: turn.workingPath,
      })
      return 'Done.'
    }
    return { turns, agent }
  }

  /** Fires a task now and waits until that run started its Run and the Run ended. */
  async function runNowAndSettle(taskId: string, agent: ScriptedAgent) {
    const before = (await runsOf(taskId, agent)).length
    const requested = await schedules({ operation: 'run-now', taskId }, agent)
    // Refused when the scheduler is firing the task on its own, which this wait would never see.
    if (requested.effect !== 'run-requested') throw new Error(JSON.stringify(requested))
    // A run still being sent reads as started, with no Session yet.
    const settled = async () => {
      const runs = await runsOf(taskId, agent)
      return runs.length === before + 1 && (runs[0]?.status !== 'started' || runs[0].sessionId)
    }
    await eventually(
      async () => Boolean(await settled()),
      'the run fired now to start its Session or fail',
    )
    const [latest] = await runsOf(taskId, agent)
    if (latest?.status !== 'started' || !latest.sessionId) throw new Error(JSON.stringify(latest))
    const sessionId = latest.sessionId
    await eventually(
      async () => (await latestRunStatus(sessionId)) === 'completed',
      'the Run the fired task started to complete',
    )
    return sessionId
  }

  /** The Session's latest Run status, as the sidebar lists it. */
  async function latestRunStatus(sessionId: string) {
    const { listSessions } = await import('../../store/sessions')
    const sessions = await listSessions()
    return sessions.find((session) => session.id === sessionId)?.latestRun?.status
  }

  function newChatEachTime(name: string, prompt: string, archiveFinishedSessions = false) {
    return {
      operation: 'create',
      input: {
        name,
        prompt,
        enabled: true,
        schedule: { kind: 'daily', at: '08:00' },
        timeZone: 'UTC',
        target: { kind: 'launch', projectPath: null, archiveFinishedSessions },
      },
    } satisfies ScheduledTasksCommand
  }

  return { schedules, createdTask, runsOf, recordingAgent, runNowAndSettle, newChatEachTime }
}
