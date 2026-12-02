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
import { asarUnpackedPath } from '../src/main/utils/asar-unpacked-path'
import { UNBOUND_JOBS } from './native-child-script-probe-jobs'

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

interface ChildOutcome {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly stdout: string
  readonly stderr: string
}

/**
 * Waits for `child` to end, killing it at the deadline; `onStart` runs once it was spawned. It
 * ends at `close`, once its output is read, or at `exit` for a child with an IPC channel: Node
 * never closes a child whose channel was disconnected before it was killed (the embedding child
 * kills itself on disconnect), on Electron as on Node 24.
 */
async function outcomeOf(
  child: ChildProcess,
  timeoutMs: number,
  label: string,
  options: { readonly onStart?: () => void; readonly endsAt?: 'close' | 'exit' } = {},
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
      if (options.onStart) child.once('spawn', options.onStart)
      child.once(options.endsAt ?? 'close', (code: number | null, signal: NodeJS.Signals | null) =>
        resolve({ code, signal, stdout, stderr }),
      )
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
    const outcome = await outcomeOf(child, timeoutMs, SESSION_EMBEDDING_FILE_NAME, {
      onStart: () => child.send(request),
      endsAt: 'exit',
    })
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
