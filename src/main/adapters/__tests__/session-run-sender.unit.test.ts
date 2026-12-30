import { FollowUpId, RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  insertRun,
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import type { AgentSteeringInput } from '../../ports/agent-steering-service'
import { hydrateSessionMessage } from '../../store/session-details/message-hydration'
import { mergeMetadataJsonWithUserInputOrigin } from '../pi/agent-kernel/user-input-origin-metadata'
import { loadRunExecutionProfile } from '../session-control-run-executor-profile'
import { createSessionControlSteeringService } from '../session-control-steering-adapter'
import { loadRunSenderOrigin, loadSteerSenderOrigin } from '../session-run-sender'

function makeRecordingInner(received: AgentSteeringInput[]) {
  return {
    steer: (input: AgentSteeringInput) =>
      Effect.sync(() => {
        received.push(input)
        return { accepted: true as const, receipt: { delivery: 'handled' as const } }
      }),
    readUndelivered: () => Effect.succeed([]),
    forgetUndelivered: () => Effect.void,
  }
}

describe('SQLite sender provenance resolution', () => {
  useLinkDatabase()

  const seedTopology = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const now = 1000
    yield* sql`
      INSERT INTO sessions (id, pi_session_id, title, project_path, created_at, updated_at)
      VALUES
        ('queen-1', 'pi-queen-1', 'Main coordinator', '/project', ${now}, ${now}),
        ('worker-a', 'pi-worker-a', 'api-refactor', '/project', ${now}, ${now}),
        ('worker-b', 'pi-worker-b', 'ui-polish', '/project', ${now}, ${now}),
        ('other-root', 'pi-other-root', 'Release prep', '/project', ${now}, ${now})
    `
    yield* sql`
      INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
      VALUES ('run-queen-1', 'queen-1', 'active', '{"callerId":"gui:local-user"}', ${now}, ${now})
    `
    yield* sql`
      INSERT INTO session_spawn_lineage (
        child_session_id, parent_session_id, parent_run_id, hive_root_session_id, depth, created_at
      ) VALUES
        ('worker-a', 'queen-1', 'run-queen-1', 'queen-1', 1, ${now}),
        ('worker-b', 'queen-1', 'run-queen-1', 'queen-1', 1, ${now})
    `
    yield* sql`
      INSERT INTO session_client_profiles (
        id, name, credential_verifier, capabilities_json, scope_json, authorization_ceiling,
        created_at, updated_at
      ) VALUES (
        'prof-ci', 'ci-bot', 'hash', '[]', '{"all":false}', 'ask-for-approval', ${now}, ${now}
      )
    `
  })

  it('resolves Queen, named Worker, named Session, CLI profile, CLI, MCP, and omits desktop user', async () => {
    const results = await runLinks(
      Effect.gen(function* () {
        yield* seedTopology
        const sql = yield* SqlClient.SqlClient
        return {
          desktop: yield* loadRunSenderOrigin(sql, {
            callerId: 'gui:local-user',
            targetHiveRootSessionId: 'queen-1',
          }),
          queen: yield* loadRunSenderOrigin(sql, {
            callerId: 'session-agent:queen-1:run-queen-1',
            targetHiveRootSessionId: 'queen-1',
          }),
          worker: yield* loadRunSenderOrigin(sql, {
            callerId: 'session-agent:worker-a:run-wa',
            targetHiveRootSessionId: 'queen-1',
          }),
          otherSession: yield* loadRunSenderOrigin(sql, {
            callerId: 'session-agent:other-root:run-o',
            targetHiveRootSessionId: 'queen-1',
          }),
          cliProfile: yield* loadRunSenderOrigin(sql, {
            callerId: 'profile:prof-ci',
            targetHiveRootSessionId: null,
          }),
          cli: yield* loadRunSenderOrigin(sql, {
            callerId: 'local-user:devbox',
            targetHiveRootSessionId: null,
          }),
          mcp: yield* loadRunSenderOrigin(sql, {
            callerId: 'transient-mcp:digest',
            targetHiveRootSessionId: null,
          }),
        }
      }),
    )

    expect(results).toEqual({
      desktop: undefined,
      queen: { kind: 'queen', sessionId: 'queen-1' },
      worker: { kind: 'worker', sessionId: 'worker-a', label: 'api-refactor' },
      otherSession: { kind: 'session', sessionId: 'other-root', label: 'Release prep' },
      cliProfile: { kind: 'cli-profile', label: 'ci-bot' },
      cli: { kind: 'cli' },
      mcp: { kind: 'mcp' },
    })
  })

  it('resolves Queen, Worker, and CLI profile callers identically on mid-Run steers', async () => {
    const results = await runLinks(
      Effect.gen(function* () {
        yield* seedTopology
        const sql = yield* SqlClient.SqlClient
        return {
          queen: yield* loadSteerSenderOrigin(sql, {
            sessionId: 'worker-a',
            callerId: 'session-agent:queen-1:run-queen-1',
          }),
          worker: yield* loadSteerSenderOrigin(sql, {
            sessionId: 'worker-b',
            callerId: 'session-agent:worker-a:run-wa',
          }),
          profile: yield* loadSteerSenderOrigin(sql, {
            sessionId: 'worker-a',
            callerId: 'profile:prof-ci',
          }),
        }
      }),
    )
    expect(results).toEqual({
      queen: { kind: 'queen', sessionId: 'queen-1' },
      worker: { kind: 'worker', sessionId: 'worker-a', label: 'api-refactor' },
      profile: { kind: 'cli-profile', label: 'ci-bot' },
    })
  })

  it('resolves senderContext through SQL and omits sender on SQL lookup failure', async () => {
    const received: AgentSteeringInput[] = []
    const fallbackReceived: AgentSteeringInput[] = []
    await runLinks(
      Effect.gen(function* () {
        yield* seedTopology
        const sql = yield* SqlClient.SqlClient
        const adapter = createSessionControlSteeringService(sql, makeRecordingInner(received))
        yield* adapter.steer({
          runId: 'run-wa',
          text: 'Stop and rebase first.',
          attachments: [],
          sender: { kind: 'session', sessionId: 'queen-1' },
          senderContext: { sessionId: 'worker-a', callerId: 'session-agent:queen-1:run-queen-1' },
          delivery: { kind: 'promoted-follow-up', followUpId: FollowUpId('fu-1') },
        })
        const failingSql = new Proxy(sql, {
          apply: () => Effect.fail(new Error('db busy')),
        })
        const fallbackAdapter = createSessionControlSteeringService(
          failingSql,
          makeRecordingInner(fallbackReceived),
        )
        yield* fallbackAdapter.steer({
          runId: 'run-wa',
          text: 'Steer during db fault.',
          attachments: [],
          sender: { kind: 'session', sessionId: 'queen-1' },
          senderContext: { sessionId: 'worker-a', callerId: 'session-agent:queen-1:run-queen-1' },
          delivery: { kind: 'promoted-follow-up', followUpId: FollowUpId('fu-2') },
        })
      }),
    )
    expect(received[0]?.sender).toEqual({ kind: 'queen', sessionId: 'queen-1' })
    expect(received[0]?.senderContext).toBeUndefined()
    expect(fallbackReceived[0]?.sender).toBeUndefined()
  })

  it('prefers authorCallerId over callerId in loadRunExecutionProfile and omits sender on watch wakes', async () => {
    const result = await runLinks(
      Effect.gen(function* () {
        yield* seedTopology
        const sql = yield* SqlClient.SqlClient
        const profileJson = JSON.stringify({ modelId: 'openai/gpt-5.4', thinkingLevel: 'medium' })
        yield* sql`
          INSERT INTO session_execution_profiles (
            session_id, profile_json, resolved_agent_snapshot_json,
            authority_origin_caller_id, authorization_ceiling, created_at, updated_at
          ) VALUES ('worker-a', ${profileJson}, NULL, 'gui:local-user', 'ask-for-approval', 1, 1)
        `
        yield* sql`
          INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
          VALUES ('worker-a', 'worktree', 1)
        `
        // Adopted follow-up: desktop user delivers, Queen authored it.
        yield* sql`
          INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
          VALUES (
            'run-adopted',
            'worker-a',
            'active',
            ${JSON.stringify({
              callerId: 'gui:local-user',
              authorCallerId: 'session-agent:queen-1:run-queen-1',
            })},
            1,
            1
          )
        `
        const adopted = yield* loadRunExecutionProfile(sql, {
          sessionId: SessionId('worker-a'),
          runId: RunId('run-adopted'),
        })

        // Watch wake takes precedence over generic sender.
        yield* insertRun('worker-a', 'run-watch', 'watch-key-1', 'profile:prof-ci')
        yield* sql`
          INSERT INTO change_request_watch_wakes (
            idempotency_key, session_id, caller_id, origin_json, created_at
          ) VALUES (
            'watch-key-1',
            'worker-a',
            'profile:prof-ci',
            ${JSON.stringify({ url: 'https://github.com/o/r/pull/12', number: 12, title: 'Fix' })},
            1
          )
        `
        const watchRun = yield* loadRunExecutionProfile(sql, {
          sessionId: SessionId('worker-a'),
          runId: RunId('run-watch'),
        })

        return {
          adoptedSender: adopted.sender,
          watchSender: watchRun.sender,
          watch: watchRun.changeRequestWatch,
        }
      }),
    )

    expect(result.adoptedSender).toEqual({ kind: 'queen', sessionId: 'queen-1' })
    expect(result.watch).toEqual({
      url: 'https://github.com/o/r/pull/12',
      number: 12,
      title: 'Fix',
    })
    expect(result.watchSender).toBeUndefined()
  })

  it('round-trips sender provenance through metadata merge and SQLite message hydration', () => {
    const sender = { kind: 'worker' as const, label: 'api-refactor', sessionId: 'worker-a' }
    const metadataJson = mergeMetadataJsonWithUserInputOrigin('{}', {
      scheduledTask: null,
      changeRequestWatch: null,
      visualizationCheck: null,
      sender,
    })

    const hydrated = hydrateSessionMessage({
      id: 'node-1',
      session_id: 'worker-a',
      parent_id: null,
      pi_entry_type: 'message',
      kind: 'user_message',
      role: 'user',
      timestamp_ms: 1_700_000_000_000,
      content_json: JSON.stringify({ parts: [{ type: 'text', text: 'Check tests' }], model: null }),
      metadata_json: metadataJson,
      branch_hint_id: 'main',
      path_depth: 1,
      created_order: 3,
    })

    expect(hydrated.metadata.sender).toEqual(sender)
  })
})
