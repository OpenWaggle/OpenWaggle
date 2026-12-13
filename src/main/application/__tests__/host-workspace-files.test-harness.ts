/** The Session Host's workspace file operations over a recording service and real authorization. */
import { realpathSync } from 'node:fs'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, vi } from 'vitest'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
} from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'
import type { dispatchHostUiWorkspaceFilesOperation } from '../host-ui-workspace-files-dispatcher'

interface HostWorkspaceFilesHarness {
  /** Every workspace service call, in order: the method and the input it received. */
  calls: [string, unknown][]
  /** What the next write or document edit reports. */
  saveStatus: string
  /** When set, the next save or entry change waits for it before it ends. */
  hold: Promise<void> | null
  /** Git status cache invalidations, in order. */
  invalidated: string[]
  /** What the next file read answers, instead of the method's name. */
  readResult: unknown
}

const hoistedHarness = vi.hoisted<HostWorkspaceFilesHarness>(() => ({
  calls: [],
  saveStatus: 'saved',
  hold: null,
  invalidated: [],
  readResult: null,
}))
export const harness: HostWorkspaceFilesHarness = hoistedHarness

vi.mock('../../services/git-status-cache', () => ({
  invalidateGitStatusCache: (projectPath: string) => hoistedHarness.invalidated.push(projectPath),
}))

const { dispatchHostUiRequest } = await import('../host-ui-request-dispatcher')

export const PROJECT_PATH = process.cwd()
export const canonicalProject = realpathSync(PROJECT_PATH)

/** A workspace service that records each call and answers with the method's name. */
function recordingService() {
  const record =
    (method: string, result: (input: unknown) => unknown = () => ({ method })) =>
    (input?: unknown) =>
      Effect.promise(async () => {
        hoistedHarness.calls.push([method, input])
        return result(input)
      })
  const change = (method: string, result: () => unknown) => (input?: unknown) =>
    Effect.promise(async () => {
      hoistedHarness.calls.push([method, input])
      if (hoistedHarness.hold) await hoistedHarness.hold
      return result()
    })
  return fromPartial<WorkspaceFileServiceShape>({
    searchFiles: record('searchFiles', () => [{ path: 'src/main.ts', basename: 'main.ts' }]),
    searchContent: record('searchContent', () => [{ path: 'src/main.ts', line: 1 }]),
    cancelContentSearch: record('cancelContentSearch', () => undefined),
    readFile: record('readFile', () => hoistedHarness.readResult ?? { method: 'readFile' }),
    readFileWithEncoding: record('readFileWithEncoding'),
    readPage: record('readPage'),
    writeFile: change('writeFile', () => ({ status: hoistedHarness.saveStatus })),
    applyDocumentEdits: change('applyDocumentEdits', () => ({ status: hoistedHarness.saveStatus })),
    createEntry: change('createEntry', () => ({ path: 'src/new.ts' })),
    moveEntry: change('moveEntry', () => ({ path: 'src/moved.ts' })),
    duplicateEntry: change('duplicateEntry', () => ({ path: 'src/copy.ts' })),
    trashEntry: change('trashEntry', () => ({ path: 'src/copy.ts' })),
  })
}

/**
 * Every Host service the workspace file operations reach, each a fake here: a new one makes this
 * fail to compile instead of failing at run time.
 */
type WorkspaceFilesHostServices = Effect.Services<
  ReturnType<typeof dispatchHostUiWorkspaceFilesOperation>
>

const services: Layer.Layer<WorkspaceFilesHostServices> = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, recordingService()),
  Layer.succeed(
    WorkspaceProjectAuthorization,
    WorkspaceProjectAuthorization.of({
      authorize: (projectPath) => validateAuthorizedProjectPath(projectPath, [PROJECT_PATH]),
    }),
  ),
)

/**
 * The dispatcher's type names the services of every area (about 66); the workspace file
 * channels reach only those `services` provides, which the type above checks.
 */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

/** A desktop window's Host UI call, as the Session Host dispatches it. */
export function call(
  channel: HostBackedGuiChannel,
  args: readonly unknown[],
  signal?: AbortSignal,
) {
  return runInHost(
    dispatchHostUiRequest({
      caller: { callerId: 'gui:local-user' },
      negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
      request: {
        contractVersion: 1,
        requestId: `request-${channel}`,
        channel,
        args: args.map((value) => ({ kind: 'value' as const, value })),
      },
      ...(signal ? { signal } : {}),
    }).pipe(Effect.provide(services)),
  ).then((response) =>
    response.response.result.kind === 'value' ? response.response.result.value : undefined,
  )
}

export function edits(batches: number, changesPerBatch: number, text = '') {
  return {
    projectPath: PROJECT_PATH,
    path: 'src/example.ts',
    expectedRevision: 'revision-1',
    baseVersion: 0,
    batches: Array.from({ length: batches }, (_, version) => ({
      version,
      changes: Array.from({ length: changesPerBatch }, () => ({
        rangeOffset: 0,
        rangeLength: 0,
        text,
      })),
    })),
  }
}

beforeEach(() => {
  hoistedHarness.calls.length = 0
  hoistedHarness.invalidated.length = 0
  hoistedHarness.saveStatus = 'saved'
  hoistedHarness.hold = null
  hoistedHarness.readResult = null
})
