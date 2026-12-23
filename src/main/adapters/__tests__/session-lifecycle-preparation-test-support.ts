import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS, type Settings, type ThinkingLevel } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  AgentKernelService,
  type AgentKernelServiceShape,
  type CreateAgentKernelSessionInput,
  type ForkAgentKernelSessionInput,
} from '../../ports/agent-kernel-service'
import {
  type ProviderCapabilities,
  type ProviderModelCapabilities,
  ProviderService,
  type ProviderServiceShape,
} from '../../ports/provider-service'
import { ThinkingLevelDefaultService } from '../../ports/thinking-level-default-service'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { SettingsService } from '../../services/settings-service'
import { SessionLifecyclePreparationServiceLive } from '../session-lifecycle-preparation-service'

export function makeLifecyclePreparationLayer(
  filename: string,
  createdProjects: string[],
  projectPath = '/project',
  settingsOverrides: Partial<Settings> = {},
  /** Pi's default thinking level, where a new Session starts. */
  defaultThinkingLevel: ThinkingLevel = 'medium',
  /** The models Pi reports available; a default outside them is skipped (ADR 0074). */
  availableModels: readonly string[] = [],
  /** Collects what each fork asked the kernel to fork. */
  forkInputs: ForkAgentKernelSessionInput[] = [],
) {
  const sqlite = SqliteClient.layer({ filename, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE })
  const schema = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          project_path TEXT,
          title TEXT NOT NULL DEFAULT 'Session',
          title_source TEXT NOT NULL DEFAULT 'manual', title_needs_refinement INTEGER NOT NULL DEFAULT 0,
          pi_session_id TEXT NOT NULL DEFAULT 'pi-source',
          pi_session_file TEXT,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL DEFAULT 1,
          environment_mode TEXT NOT NULL DEFAULT 'local',
          worktree_path TEXT,
          worktree_base_ref TEXT,
          worktree_start_from_origin INTEGER NOT NULL DEFAULT 0,
          authorization_mode_override TEXT,
          last_active_node_id TEXT
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE workspace_resources (
          id TEXT PRIMARY KEY,
          project_path TEXT,
          kind TEXT NOT NULL,
          working_path TEXT NOT NULL
        )
      `)
      // A spawn or fork reads where its source works: a Chat's Workers share its Chat folder.
      yield* sql.unsafe(`
        CREATE TABLE session_workspace_bindings (
          session_id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL
        )
      `)
      // A fork reads whether its source is a Chat, which owns the Chat folder it works in.
      yield* sql.unsafe(`
        CREATE TABLE session_chat_folders (
          session_id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE session_execution_profiles (
          session_id TEXT PRIMARY KEY,
          profile_json TEXT NOT NULL,
          resolved_agent_snapshot_json TEXT,
          authority_origin_caller_id TEXT NOT NULL DEFAULT 'local-user',
          authority_scope_snapshot_json TEXT,
          authorization_ceiling TEXT NOT NULL
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE session_nodes (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          metadata_json TEXT NOT NULL
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE session_lifecycle_preparation_attempts (
          attempt_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          pi_session_file TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)
      // A fork reads whether its source is a discovered Pi session (ADR 0051).
      yield* sql.unsafe(`
        CREATE TABLE pi_session_adoptions (
          session_id TEXT PRIMARY KEY,
          adopted_at INTEGER NOT NULL,
          cwd TEXT
        )
      `)
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${'session-parent'}, ${projectPath})`
      yield* sql`
        INSERT INTO session_execution_profiles (
          session_id, profile_json, resolved_agent_snapshot_json, authorization_ceiling
        ) VALUES (
          ${'session-parent'},
          ${'{"modelId":"provider/parent","thinkingLevel":"high"}'},
          ${null},
          ${'yolo'}
        )
      `
    }).pipe(Effect.provide(sqlite)),
  )
  const dependencies = Layer.mergeAll(
    Layer.succeed(
      AgentKernelService,
      fromPartial<AgentKernelServiceShape>({
        createSession: ({ projectPath }: CreateAgentKernelSessionInput) =>
          Effect.sync(() => {
            createdProjects.push(projectPath)
            return { piSessionId: `pi-${createdProjects.length}` }
          }),
        forkSession: (input: ForkAgentKernelSessionInput) => {
          forkInputs.push(input)
          return Effect.succeed({
            cancelled: false,
            piSessionId: 'pi-forked',
            piSessionFile: '/tmp/pi-forked.jsonl',
            sessionSnapshot: {
              nodes: [
                {
                  id: 'fork-node',
                  parentId: null,
                  piEntryType: 'message',
                  kind: 'user_message',
                  role: 'user',
                  timestampMs: 1,
                  contentJson: '{}',
                  metadataJson: '{}',
                  pathDepth: 0,
                  createdOrder: 0,
                },
              ],
              activeNodeId: 'fork-node',
            },
            editorText: input.position === 'before' ? 'Retry this' : undefined,
          })
        },
      }),
    ),
    Layer.succeed(SettingsService, {
      get: () =>
        Effect.succeed({
          ...DEFAULT_SETTINGS,
          selectedModel: SupportedModelId('provider/model'),
          ...settingsOverrides,
          sessionHostParentConcurrencyLimitsByProject: { [projectPath]: 9 },
        }),
      update: () => Effect.void,
      initialize: () => Effect.void,
      flushForTests: () => Effect.void,
    }),
    Layer.succeed(
      ProviderService,
      fromPartial<ProviderServiceShape>({
        getAll: () =>
          Effect.succeed([
            fromPartial<ProviderCapabilities>({
              id: 'test',
              models: availableModels.map((id) =>
                fromPartial<ProviderModelCapabilities>({ id, available: true }),
              ),
            }),
          ]),
      }),
    ),
    Layer.succeed(ThinkingLevelDefaultService, {
      getDefault: () => Effect.succeed(defaultThinkingLevel),
      getConfiguredDefault: () => Effect.succeed(defaultThinkingLevel),
      setDefault: () => Effect.void,
    }),
  )
  return Layer.mergeAll(
    sqlite,
    schema,
    dependencies,
    SessionLifecyclePreparationServiceLive.pipe(
      Layer.provide(Layer.mergeAll(sqlite, dependencies)),
    ),
  )
}
