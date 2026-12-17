// A process of its own: it installs the main process's platform services before any main module
// it loads reads them (ADR 0089), as start-electron-qa.ts and the other launchers run no composition root.
import '../../src/main/install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { resolveLocalSessionHostPaths } from '../../src/main/session-host/local-session-paths'
import { buildSafeElectronEnvironment } from '../safe-electron-environment'
import {
  type CompleteLiveQaCleanupInput,
  type LiveQaLifecycleState,
  runLiveQaProfileLifecycle,
} from './live-session-orchestration-lifecycle'
import { prepareLiveQaCliExecutable } from './live-session-cli-executable'
import {
  assertSingleInstanceLockDeniedMarker,
  singleInstanceLockDeniedArguments,
  singleInstanceLockDeniedMarkerPath,
  waitForNormalSecondInstanceExit,
} from './single-instance-lock-proof'
import {
  type CliOutcome,
  cliOutcome,
  launchGui,
  runJsonCli,
  stopChild,
  waitForHost,
} from './live-session-orchestration-support'
import { launchInWindowsJobObject } from './windows-job-object'
import { isInvokedDirectly } from '../support/direct-invocation'

const ARGUMENT_SEPARATOR = '--'
const FIRST_USER_ARGUMENT_INDEX = 2
const SEMANTIC_SEARCH_TIMEOUT_MS = 30_000
const SEMANTIC_SEARCH_PROCESS_TIMEOUT_MS = 35_000
// The search model (~135 MB) downloads from Hugging Face into the fresh profile on first use. A
// failed or slow download is retried by the Host no sooner than 15 s later
// (SESSION_EMBEDDING_MODEL_RETRY_BASE_MS), so a single 30 s search turns one slow or failed
// download on a shared runner into a red nightly. The search is tried again past that delay.
const SEMANTIC_SEARCH_ATTEMPTS = 3
const SEMANTIC_SEARCH_RETRY_DELAY_MS = 16_000
const LEGACY_SESSION_ID = 'packaged-cutover-session'
const LEGACY_SESSION_CREATED_AT = 10
const LEGACY_SESSION_UPDATED_AT = 20

type PackagedStartupScenario = 'fresh' | 'legacy'

interface PackagedStartupScenarioInput {
  readonly executable: string
  readonly scenario: PackagedStartupScenario
  readonly userDataRoot: string
}

interface PackagedStartupScenarioDependencies {
  readonly cleanup?: (input: CompleteLiveQaCleanupInput) => Promise<void>
  readonly prepareCliExecutable?: typeof prepareLiveQaCliExecutable
  readonly seedLegacyDatabase?: (databasePath: string) => void
}

function seedLegacyDatabase(databasePath: string) {
  const database = new Database(databasePath)
  try {
    database.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE _migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      INSERT INTO _migrations VALUES (25, 'session-authorization-mode-override', 'now');
      CREATE TABLE settings_store (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        pi_session_id TEXT NOT NULL UNIQUE,
        pi_session_file TEXT,
        project_path TEXT,
        title TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        waggle_config_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_active_node_id TEXT,
        last_active_branch_id TEXT,
        environment_mode TEXT NOT NULL DEFAULT 'local',
        worktree_path TEXT,
        worktree_base_ref TEXT,
        worktree_start_from_origin INTEGER NOT NULL DEFAULT 0,
        authorization_mode_override TEXT
      );
      CREATE TABLE session_nodes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        parent_id TEXT,
        pi_entry_type TEXT NOT NULL,
        kind TEXT NOT NULL,
        role TEXT,
        timestamp_ms INTEGER NOT NULL,
        content_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        branch_hint_id TEXT,
        path_depth INTEGER NOT NULL,
        created_order INTEGER NOT NULL
      );
      CREATE TABLE session_active_runs (
        run_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        branch_id TEXT NOT NULL,
        run_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        runtime_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    database
      .prepare(`
        INSERT INTO sessions (
          id, pi_session_id, project_path, title, created_at, updated_at,
          environment_mode, authorization_mode_override
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        LEGACY_SESSION_ID,
        'packaged-cutover-pi-session',
        process.cwd(),
        'Packaged cutover fixture',
        LEGACY_SESSION_CREATED_AT,
        LEGACY_SESSION_UPDATED_AT,
        'local',
        'ask-for-approval',
      )
  } finally {
    database.close()
  }
}

function packagedGuiArguments(platform: NodeJS.Platform = process.platform) {
  return platform === 'linux' ? ['--no-sandbox'] : []
}

export function packagedSecondInstanceArguments(
  userDataRoot: string,
  platform: NodeJS.Platform = process.platform,
) {
  const markerPath = singleInstanceLockDeniedMarkerPath(userDataRoot)
  return [...packagedGuiArguments(platform), ...singleInstanceLockDeniedArguments(markerPath)]
}

async function assertLegacySessionMigrated(
  executable: string,
  environment: Record<string, string>,
) {
  const response = await runJsonCli(executable, environment, [
    'hive',
    'list',
    '--all',
    '--limit',
    '10',
  ])
  const sessions = cliOutcome(response).sessions
  const sessionRecords: unknown[] = Array.isArray(sessions) ? sessions : []
  if (
    !Array.isArray(sessions) ||
    !sessionRecords.some(
      (session) =>
        typeof session === 'object' &&
        session !== null &&
        'sessionId' in session &&
        session.sessionId === LEGACY_SESSION_ID,
    )
  ) {
    throw new Error('The packaged GUI did not migrate the seeded legacy Session.')
  }

  await retrySemanticSearch(async () => {
    const searchResponse = await runJsonCli(
      executable,
      environment,
      [
        'hive',
        'search',
        'packaged cutover fixture',
        '--mode',
        'semantic',
        '--require-fresh',
        '--timeout-ms',
        String(SEMANTIC_SEARCH_TIMEOUT_MS),
        '--all',
        '--limit',
        '10',
      ],
      { timeoutMs: SEMANTIC_SEARCH_PROCESS_TIMEOUT_MS },
    )
    assertPackagedSemanticSearch(cliOutcome(searchResponse))
  })
}

/** Runs the search again after a failure, up to `attempts` times, and throws the last failure. */
export async function retrySemanticSearch(
  search: () => Promise<void>,
  options: {
    readonly attempts?: number
    readonly delayMs?: number
    readonly sleep?: (ms: number) => Promise<void>
  } = {},
) {
  const attempts = options.attempts ?? SEMANTIC_SEARCH_ATTEMPTS
  const delayMs = options.delayMs ?? SEMANTIC_SEARCH_RETRY_DELAY_MS
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }))
  for (let attempt = 1; ; attempt += 1) {
    try {
      await search()
      return
    } catch (error) {
      if (attempt >= attempts) throw error
      console.warn(
        `Semantic search attempt ${String(attempt)}/${String(attempts)} failed; retrying in ${String(delayMs)}ms: ${error instanceof Error ? error.message : String(error)}`,
      )
      await sleep(delayMs)
    }
  }
}

export function assertPackagedSemanticSearch(outcome: CliOutcome) {
  const sessions = outcome.sessions
  const sessionRecords: unknown[] = Array.isArray(sessions) ? sessions : []
  const semanticReadiness = outcome.semanticReadiness
  const readinessReady =
    typeof semanticReadiness === 'object' &&
    semanticReadiness !== null &&
    'status' in semanticReadiness &&
    semanticReadiness.status === 'ready'
  if (
    outcome.operation !== 'search' ||
    outcome.searchBackend !== 'semantic' ||
    !readinessReady ||
    !Array.isArray(sessions) ||
    !sessionRecords.some(
      (session) =>
        typeof session === 'object' &&
        session !== null &&
        'sessionId' in session &&
        session.sessionId === LEGACY_SESSION_ID,
    )
  ) {
    throw new Error(
      'The packaged semantic embedding/search smoke did not return the legacy Session.',
    )
  }
}

export async function runPackagedSessionHostStartupScenario(
  input: PackagedStartupScenarioInput,
  dependencies: PackagedStartupScenarioDependencies = {},
) {
  const state: LiveQaLifecycleState = {
    gui: null,
    guiLogs: [],
    passed: false,
  }
  await runLiveQaProfileLifecycle({
    userDataRoot: input.userDataRoot,
    state,
    ...(dependencies.cleanup === undefined ? {} : { cleanup: dependencies.cleanup }),
    run: async () => {
      const paths = resolveLocalSessionHostPaths({ userDataRoot: input.userDataRoot })
      if (input.scenario === 'legacy') {
        const seedDatabase = dependencies.seedLegacyDatabase ?? seedLegacyDatabase
        seedDatabase(paths.legacyDatabasePath)
      }
      const environment = buildSafeElectronEnvironment({
        OPENWAGGLE_AUTOMATION: '1',
        OPENWAGGLE_USER_DATA_DIR: input.userDataRoot,
      })
      const cliExecutable = await (dependencies.prepareCliExecutable ?? prepareLiveQaCliExecutable)(
        {
          executable: input.executable,
          workingDirectory: input.userDataRoot,
        },
      )
      state.gui = await launchGui(input.executable, environment, packagedGuiArguments())
      state.guiLogs.push(state.gui.logs)
      await waitForHost(cliExecutable, environment)
      const lockDeniedMarkerPath = singleInstanceLockDeniedMarkerPath(input.userDataRoot)
      const secondInstanceArguments = packagedSecondInstanceArguments(input.userDataRoot)
      if (process.platform === 'win32') {
        const secondGui = await launchInWindowsJobObject(
          input.executable,
          environment,
          secondInstanceArguments,
        )
        state.guiLogs.push(secondGui.logs)
        try {
          await secondGui.waitForNormalExit()
          await assertSingleInstanceLockDeniedMarker(lockDeniedMarkerPath)
        } finally {
          await secondGui.terminateAndWait()
        }
      } else {
        const secondGui = await launchGui(input.executable, environment, secondInstanceArguments)
        state.guiLogs.push(secondGui.logs)
        try {
          await waitForNormalSecondInstanceExit(secondGui.child)
          await assertSingleInstanceLockDeniedMarker(lockDeniedMarkerPath)
        } finally {
          await stopChild(secondGui.child)
        }
      }
      if (state.gui.child.exitCode !== null || state.gui.child.signalCode !== null) {
        throw new Error('The primary packaged GUI exited after the second-instance probe.')
      }
      await waitForHost(cliExecutable, environment)
      await fs.access(paths.databasePath)
      if (input.scenario === 'legacy') {
        await fs.access(paths.recoveryDatabasePath)
        await assertLegacySessionMigrated(cliExecutable, environment)
      }
      state.passed = true
    },
  })
}

async function runScenario(executable: string, scenario: PackagedStartupScenario) {
  const userDataRoot = await fs.mkdtemp(path.join(os.tmpdir(), `openwaggle-${scenario}-startup-`))
  await runPackagedSessionHostStartupScenario({ executable, scenario, userDataRoot })
}

export async function verifyPackagedSessionHostStartup(executable: string) {
  await runScenario(executable, 'fresh')
  await runScenario(executable, 'legacy')
}

async function main() {
  const userArguments = process.argv.slice(FIRST_USER_ARGUMENT_INDEX)
  const executable = userArguments.find((argument) => argument !== ARGUMENT_SEPARATOR)
  if (executable === undefined || executable.trim().length === 0) {
    throw new Error('Usage: packaged-session-host-startup-smoke.ts <packaged-executable>')
  }
  const resolvedExecutable = path.resolve(executable)
  await verifyPackagedSessionHostStartup(resolvedExecutable)
  console.log(`packaged Session Host startup smoke passed: ${resolvedExecutable}`)
}

if (isInvokedDirectly(import.meta.url)) {
  void main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
