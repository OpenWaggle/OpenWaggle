import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { MCP_PACKAGE_RUNNER_PROBE_FILE_NAME } from '../src/main/adapters/mcp/runtime/mcp-package-runner-probe-job'
import {
  SESSION_EMBEDDING_FILE_NAME,
  type SessionEmbeddingJob,
  type SessionEmbeddingRequest,
} from '../src/main/adapters/session-embedding-job'
import {
  SESSION_EXPORT_COPY_INSTALL_FILE_NAME,
  type SessionExportCopyInstallJob,
} from '../src/main/adapters/session-export-copy-install-job'
import {
  AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
  type AgentDefinitionCatalogReaderJob,
} from '../src/main/agents/agent-definition-catalog-reader-job'
import {
  AGENT_DEFINITION_MUTATION_FILE_NAME,
  type AgentDefinitionMutationJob,
} from '../src/main/agents/agent-definition-mutation-job'
import {
  CLI_SHIM_MUTATION_FILE_NAME,
  type CliShimMutationJob,
} from '../src/main/services/cli-shim-mutation-job'
import {
  PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
  type ProfileCredentialInstallerJob,
} from '../src/main/session-host/profile-credential-installer-job'
import {
  type OwnedFileJob,
  PROFILE_CREDENTIAL_OWNED_FILE_NAME,
} from '../src/main/session-host/profile-credential-owned-file-job'
import { asarUnpackedPath } from '../src/main/utils/asar-unpacked-path'
import {
  PINNED_DIRECTORY_CREATOR_FILE_NAME,
  type PinnedDirectoryCreatorJob,
} from '../src/main/utils/pinned-directory-creator-job'

/**
 * The packaged probe's checks of the child script entries (scripts/vite/main-worker-entries.ts):
 * each is started from the main build's directory the way the app starts it, by the probe's own
 * runtime (the packaged Electron as Node, which reads inside app.asar), with its job as one JSON
 * argument. The children inherit the probe's environment, `ELECTRON_RUN_AS_NODE` included.
 */

/** How long one bound helper gets to start, read its job and refuse the directory. */
export const BOUND_ENTRY_PROBE_TIMEOUT_MS = 15_000
/** How long the embedding entry gets to load transformers.js and answer one request. */
export const EMBEDDING_ENTRY_PROBE_TIMEOUT_MS = 60_000
/** How long the user's Node gets to run the unpacked package-runner probe. */
export const PACKAGE_RUNNER_PROBE_TIMEOUT_MS = 15_000

/** What every bound helper exits with when its working directory is not the one it was bound to. */
const UNBOUND_DIRECTORY_EXIT_CODE = 73
/** A `dev:ino` no directory has. */
const UNBOUND = 'unbound'

/**
 * A job each bound helper (`BOUND_CHILD_SCRIPT_ENTRIES`) accepts, by the file it is emitted to, bound to a directory that is not
 * its working directory: the helper must start, read the job and refuse before it touches anything.
 */
const UNBOUND_JOBS: ReadonlyMap<string, object> = new Map<string, object>([
  [
    PINNED_DIRECTORY_CREATOR_FILE_NAME,
    {
      expectedDirectory: UNBOUND,
      mode: 0o700,
      component: 'probe',
    } satisfies PinnedDirectoryCreatorJob,
  ],
  [
    AGENT_DEFINITION_CATALOG_READER_FILE_NAME,
    { expectedIdentity: UNBOUND } satisfies AgentDefinitionCatalogReaderJob,
  ],
  [
    AGENT_DEFINITION_MUTATION_FILE_NAME,
    {
      mode: 'delete',
      destination: 'probe.md',
      pending: '.probe.pending',
      displaced: '.probe.displaced',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
      sourceDigest: 'none',
      faultInjection: 'none',
    } satisfies AgentDefinitionMutationJob,
  ],
  [
    CLI_SHIM_MUTATION_FILE_NAME,
    {
      mode: 'remove',
      target: 'probe',
      pendingName: '.probe.pending',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
    } satisfies CliShimMutationJob,
  ],
  [
    PROFILE_CREDENTIAL_INSTALLER_FILE_NAME,
    {
      mode: 'remove',
      target: 'probe.credential',
      pending: '.probe.pending',
      displaced: '.probe.displaced',
      expectedDirectory: UNBOUND,
      expectedIdentity: 'missing',
      expectedDigest: 'missing',
    } satisfies ProfileCredentialInstallerJob,
  ],
  [
    PROFILE_CREDENTIAL_OWNED_FILE_NAME,
    {
      operation: 'list',
      name: 'unused',
      expectedDirectory: UNBOUND,
      prefix: '',
      suffix: '',
      expectedIdentity: 'missing',
      displaced: 'unused',
    } satisfies OwnedFileJob,
  ],
  [
    SESSION_EXPORT_COPY_INSTALL_FILE_NAME,
    {
      pendingName: '.probe.pending',
      destinationName: 'probe.export',
      expectedDirectory: UNBOUND,
      expectedDigest: 'missing',
      mode: 'create',
    } satisfies SessionExportCopyInstallJob,
  ],
])

/**
 * The bound helper entries the probe starts. This file loads no build tooling, since the probe is
 * bundled to run inside the packaged app; a unit test holds the list to `BOUND_CHILD_SCRIPT_ENTRIES`.
 */
export const BOUND_ENTRY_PROBE_FILES = [...UNBOUND_JOBS.keys()]

interface ChildOutcome {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly stdout: string
  readonly stderr: string
}

/** Waits for `child` to exit, killing it at the deadline; `onStart` runs once it was spawned. */
async function outcomeOf(
  child: ChildProcess,
  timeoutMs: number,
  label: string,
  onStart: () => void = () => undefined,
) {
  let stdout = ''
  let stderr = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk
  })
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<ChildOutcome>((resolve, reject) => {
      deadline = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`${label} did not finish within ${timeoutMs} ms. ${stderr.trim()}`))
      }, timeoutMs)
      child.once('error', reject)
      child.once('spawn', onStart)
      child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }))
    })
  } finally {
    clearTimeout(deadline)
  }
}

/**
 * Starts every bound helper entry in `mainDirectory` with a job bound to another directory, and
 * requires each to refuse it with exit 73: the entry loaded from where the build put it, read its
 * job, and checked its directory before anything else.
 */
export async function assertBoundEntriesRefuseUnboundDirectory(
  mainDirectory: string,
  timeoutMs: number = BOUND_ENTRY_PROBE_TIMEOUT_MS,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openwaggle-bound-entry-probe-'))
  try {
    for (const [fileName, job] of UNBOUND_JOBS) {
      const child = spawn(
        process.execPath,
        [path.join(mainDirectory, fileName), JSON.stringify(job)],
        {
          cwd: directory,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      )
      const outcome = await outcomeOf(child, timeoutMs, fileName)
      if (outcome.code !== UNBOUND_DIRECTORY_EXIT_CODE) {
        throw new Error(
          `${fileName} exited with ${String(outcome.signal ?? outcome.code)} instead of ` +
            `refusing a directory it was not bound to (${UNBOUND_DIRECTORY_EXIT_CODE}). ${outcome.stderr.trim()}`,
        )
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function isErrorReply(value: unknown, id: number) {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'error' &&
    'id' in value &&
    value.id === id
  )
}

/**
 * Starts the embedding entry in `mainDirectory` with the transformers.js the main build loads, and
 * asks it to embed with a model that is not there: it must load transformers.js from the app and
 * answer over IPC with the error, as it answers the Host.
 */
export async function assertEmbeddingEntryAnswers(
  mainDirectory: string,
  timeoutMs: number = EMBEDDING_ENTRY_PROBE_TIMEOUT_MS,
) {
  const models = await mkdtemp(path.join(os.tmpdir(), 'openwaggle-embedding-entry-probe-'))
  try {
    const job = {
      modelId: 'openwaggle/probe-model-not-present',
      revision: 'main',
      dtype: 'q8',
      localModelPath: models,
      allowRemoteModels: false,
      transformersPath: createRequire(path.join(mainDirectory, 'index.js')).resolve(
        '@huggingface/transformers',
      ),
    } satisfies SessionEmbeddingJob
    const request = { type: 'embed', id: 1, texts: ['probe'] } satisfies SessionEmbeddingRequest
    const child = spawn(
      process.execPath,
      [path.join(mainDirectory, SESSION_EMBEDDING_FILE_NAME), JSON.stringify(job)],
      { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced' },
    )
    const replies = { answered: false }
    child.on('message', (message: unknown) => {
      replies.answered ||= isErrorReply(message, request.id)
      if (replies.answered && child.connected) child.disconnect()
    })
    const outcome = await outcomeOf(child, timeoutMs, SESSION_EMBEDDING_FILE_NAME, () =>
      child.send(request),
    )
    if (!replies.answered) {
      throw new Error(
        `${SESSION_EMBEDDING_FILE_NAME} ended (${String(outcome.signal ?? outcome.code)}) without ` +
          `answering an embedding request. ${outcome.stderr.trim()}`,
      )
    }
  } finally {
    await rm(models, { recursive: true, force: true })
  }
}

function isProbeOutput(value: unknown) {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'node' in value &&
    typeof value.node === 'string'
  )
}

/**
 * Runs the package-runner probe entry with plain Node (`nodeExecutable`), from the copy outside
 * app.asar the Host hands a runner, and requires the JSON line the Host reads.
 */
export async function assertPackageRunnerProbeRuns(
  mainDirectory: string,
  nodeExecutable: string,
  timeoutMs: number = PACKAGE_RUNNER_PROBE_TIMEOUT_MS,
) {
  const script = asarUnpackedPath(path.join(mainDirectory, MCP_PACKAGE_RUNNER_PROBE_FILE_NAME))
  const child = spawn(nodeExecutable, [script], { stdio: ['ignore', 'pipe', 'pipe'] })
  const outcome = await outcomeOf(child, timeoutMs, MCP_PACKAGE_RUNNER_PROBE_FILE_NAME)
  let parsed: unknown
  try {
    parsed = JSON.parse(outcome.stdout)
  } catch {
    parsed = undefined
  }
  if (outcome.code !== 0 || !isProbeOutput(parsed)) {
    throw new Error(
      `${script} run by ${nodeExecutable} exited with ${String(outcome.signal ?? outcome.code)} ` +
        `and printed ${JSON.stringify(outcome.stdout)} instead of its PATH and node. ${outcome.stderr.trim()}`,
    )
  }
}
