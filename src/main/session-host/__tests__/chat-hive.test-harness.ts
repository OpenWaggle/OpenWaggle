import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Schedule from 'effect/Schedule'
import * as Scope from 'effect/Scope'
import { afterEach, beforeEach, vi } from 'vitest'
import type { SynchronousExtensionFactory } from '../../adapters/pi/synchronous-extension-factory'
import type { SessionControlRunExecutionInput } from '../../ports/session-control-run-executor'
import type { AppServices } from '../../runtime'

/**
 * A Session Host on a temporary profile, run for real, where only the agent is replaced: each
 * Run's agent is a script that calls the Hive tool `createRunSessionsExtension` registers, the
 * way Pi's agent loop calls it. The test file mocks `electron` with `state.userDataDir`.
 */
type PiExtensionApi = Parameters<SynchronousExtensionFactory>[0]
type PiToolDefinition = Parameters<PiExtensionApi['registerTool']>[0]

export function setUpChatHiveHost(state: { userDataDir: string }) {
  const host = { root: '' }
  let gatewayScope: Scope.Closeable | undefined
  let releaseEventRuntime: (() => void) | undefined
  beforeEach(async () => {
    // Archiving a Worker takes the Host's desktop fences, which a running Session Host provides.
    const { installSessionHostEventRuntime } = await import('../session-host-events')
    const { SessionHostEventHub } = await import('../../application/session-host-event-hub')
    const { SessionHostLiveness } = await import('../../application/session-host-liveness')
    releaseEventRuntime = installSessionHostEventRuntime({
      eventHub: new SessionHostEventHub(),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
    })
    host.root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-chat-hive-')))
    state.userDataDir = path.join(host.root, 'user-data')
    vi.stubEnv('HOME', path.join(host.root, 'home'))
    vi.stubEnv('PI_CODING_AGENT_DIR', path.join(host.root, 'pi-agent'))
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    const { SettingsService } = await import('../../services/settings-service')
    await run(
      Effect.flatMap(SettingsService, (settings) =>
        settings.update({ selectedModel: SupportedModelId('test/test-model') }),
      ),
    )
  })
  afterEach(async () => {
    if (gatewayScope) await Effect.runPromise(Scope.close(gatewayScope, Exit.void))
    gatewayScope = undefined
    releaseEventRuntime?.()
    releaseEventRuntime = undefined
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    vi.unstubAllEnvs()
    await fs.rm(host.root, { recursive: true, force: true })
  })

  /**
   * The agent of every Run, whichever command started it: the latest `asPerson` sets it. The Hive
   * tool gateway and the Hive wake are installed once per test, with the executor that calls it,
   * and stay installed while the Runs they start keep running.
   */
  let currentAgent: ScriptedAgent = async () => 'Done.'
  const executor = {
    execute: (input: SessionControlRunExecutionInput) =>
      Effect.tryPromise({
        try: async () => ({
          terminalStatus: 'completed' as const,
          finalResponse: await currentAgent({ ...input, ...(await hiveTool(input)) }),
        }),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }),
  }

  async function installGateway() {
    if (gatewayScope) return
    const { SessionControlRunExecutor } = await import('../../ports/session-control-run-executor')
    const { installAppSessionToolGateway } = await import('../session-tool-gateway-installer')
    const { installHiveParentWake } = await import('../hive-parent-wake-installer')
    const scope = await Effect.runPromise(Scope.make())
    gatewayScope = scope
    await run(
      Effect.gen(function* () {
        yield* installAppSessionToolGateway
        yield* installHiveParentWake
      }).pipe(Scope.provide(scope), Effect.provideService(SessionControlRunExecutor, executor)),
    )
  }

  /** Sends `payload` as the person, with `agent` running every Run from now on. */
  async function asPerson(payload: LocalSessionCommandPayload, agent: ScriptedAgent) {
    currentAgent = agent
    await installGateway()
    const { dispatchLocalSessionCommand } =
      await import('../../application/local-session-command-dispatcher')
    const { SessionControlRunExecutor } = await import('../../ports/session-control-run-executor')
    return run(
      dispatchLocalSessionCommand({ caller: { callerId: 'gui:local-user' }, payload }).pipe(
        Effect.provideService(SessionControlRunExecutor, executor),
      ),
    )
  }

  /** Runs `effect` as the Host does, a Scheduled task firing say, with `agent` running every Run. */
  async function asHost<A, E>(effect: Effect.Effect<A, E, AppServices>, agent: ScriptedAgent) {
    currentAgent = agent
    await installGateway()
    const { SessionControlRunExecutor } = await import('../../ports/session-control-run-executor')
    return run(effect.pipe(Effect.provideService(SessionControlRunExecutor, executor)))
  }

  return { host, asPerson, asHost }
}

export async function run<A, E>(effect: Effect.Effect<A, E, AppServices>) {
  const { runAppEffect } = await import('../../runtime')
  return runAppEffect(effect)
}

export function runSql<A>(query: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) {
  return run(Effect.flatMap(SqlClient.SqlClient, query))
}

export interface HiveToolResult {
  readonly text: string
  readonly isError: boolean
  readonly details: unknown
}

/** A value a test passes to the `hive` tool: a scalar, a list of ids, or a target such as `{ type, sessionId }`. */
type HiveToolParam =
  | string
  | number
  | boolean
  | readonly string[]
  | Readonly<Record<string, string>>
  | undefined

export type HiveToolCall = (params: Record<string, HiveToolParam>) => Promise<HiveToolResult>

export type ScriptedAgent = (
  turn: SessionControlRunExecutionInput & {
    readonly hive: HiveToolCall
    /** Where Pi runs the agent's tools, as `prepareActionWorkspace` resolves it. */
    readonly workingPath: string
  },
) => Promise<string>

export async function sessionDetail(sessionId: string) {
  const { getSessionDetail } = await import('../../store/session-details')
  const detail = await getSessionDetail(SessionId(sessionId))
  if (!detail) throw new Error(`No Session ${sessionId}.`)
  return detail
}

/** The Run's Hive tool, registered as `createRunSessionsExtension` registers it for Pi. */
async function hiveTool(input: SessionControlRunExecutionInput) {
  const { createRunSessionsExtension } = await import('../../adapters/pi/pi-agent-kernel-run')
  const { resolveSessionWorkingPath } =
    await import('../../adapters/pi/agent-kernel/session-manager')
  const detail = await sessionDetail(input.sessionId)
  const workingPath = resolveSessionWorkingPath(detail)
  let tool: PiToolDefinition | undefined
  createRunSessionsExtension(
    { runId: input.runId, session: detail },
    workingPath,
    detail.projectPath ?? workingPath,
    undefined,
  )(
    fromPartial<PiExtensionApi>({
      registerTool: (registered: PiToolDefinition) => {
        tool = registered
      },
      on: () => undefined,
    }),
  )
  if (!tool) throw new Error('The hive tool was not registered.')
  const registered = tool
  const hive: HiveToolCall = async (params) => {
    const result = await registered.execute(
      `call-${String(Math.random())}`,
      params,
      undefined,
      () => undefined,
      fromPartial({}),
    )
    const [content] = result.content
    return {
      text: content?.type === 'text' ? content.text : '',
      isError: 'isError' in result && result.isError,
      details: result.details,
    }
  }
  return { hive, workingPath }
}

/** The person creates a Chat, as the desktop app's New chat does. */
export async function createChat(firstMessage: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  const result = await run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: lifecyclePayload(`create-${firstMessage}`, {
        operation: 'create',
        chat: { firstMessage },
      }),
    }),
  )
  if (
    result.contract !== 'session-lifecycle-v2' ||
    result.response.outcome.effect !== 'created-root'
  ) {
    throw new Error(`The Chat was not created: ${JSON.stringify(result)}`)
  }
  return result.response.outcome.sessionId
}

/** The person's Session in a project, which makes the project one OpenWaggle knows. */
export async function createProjectSession(projectPath: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  const result = await run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: lifecyclePayload(`create-${projectPath}`, {
        operation: 'create',
        projectPath,
        workspace: { mode: 'local' },
      }),
    }),
  )
  if (
    result.contract !== 'session-lifecycle-v2' ||
    result.response.outcome.effect !== 'created-root'
  ) {
    throw new Error(`The project Session was not created: ${JSON.stringify(result)}`)
  }
  return result.response.outcome.sessionId
}

/** Whether `sessionId` is a Worker `parentId` spawned. */
export async function isWorkerOf(sessionId: string, parentId: string) {
  const rows = await runSql(
    (sql) => sql`
      SELECT 1 FROM session_spawn_lineage
      WHERE child_session_id = ${sessionId} AND parent_session_id = ${parentId}
    `,
  )
  return rows.length === 1
}

function lifecyclePayload(
  key: string,
  command: Extract<
    LocalSessionCommandPayload,
    { contract: 'session-lifecycle-v2' }
  >['request']['command'],
) {
  return {
    contract: 'session-lifecycle-v2',
    request: {
      contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
      requestId: key,
      idempotencyKey: key,
      command,
    },
  } satisfies LocalSessionCommandPayload
}

/** The person's message that starts a Run in an idle Session. */
export function startPayload(sessionId: string, text: string) {
  return {
    contract: 'session-control-v2',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: `start-${sessionId}-${text}`,
      idempotencyKey: `start-${sessionId}-${text}`,
      command: { operation: 'start', sessionId, input: { text, attachmentIds: [] } },
    },
  } satisfies LocalSessionCommandPayload
}

function lifecycleOutcome(result: HiveToolResult) {
  const details = result.details
  if (
    typeof details === 'object' &&
    details !== null &&
    'response' in details &&
    typeof details.response === 'object' &&
    details.response !== null &&
    'outcome' in details.response &&
    typeof details.response.outcome === 'object' &&
    details.response.outcome !== null
  ) {
    return details.response.outcome
  }
  throw new Error(`The Hive tool returned no outcome: ${result.text}`)
}

/** The Session a spawn, launch or create in a Hive tool result made. */
export function createdSessionId(result: HiveToolResult) {
  const outcome = lifecycleOutcome(result)
  if ('sessionId' in outcome && typeof outcome.sessionId === 'string') return outcome.sessionId
  throw new Error(`No Session was created: ${result.text}`)
}

/** The Delegation a spawn in a Hive tool result made. */
export function spawnedDelegationId(result: HiveToolResult) {
  const outcome = lifecycleOutcome(result)
  if ('delegationId' in outcome && typeof outcome.delegationId === 'string') {
    return outcome.delegationId
  }
  throw new Error(`No Worker was spawned: ${result.text}`)
}

/** Waits until `condition` holds, for what the Host does after a command returns. */
export function eventually(condition: () => Promise<boolean>) {
  return Effect.runPromise(
    Effect.tryPromise(condition).pipe(
      Effect.flatMap((met) => (met ? Effect.void : Effect.fail('pending' as const))),
      Effect.retry(Schedule.spaced('25 millis').pipe(Schedule.upTo({ duration: '10 seconds' }))),
    ),
  )
}
