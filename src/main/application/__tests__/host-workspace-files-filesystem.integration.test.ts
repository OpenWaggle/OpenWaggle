import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  isMachineStreamEvent,
  localSessionStreamFrameSchema,
} from '@shared/schemas/local-session-machine'
import { Schema } from '@shared/schema'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FilesystemWorkspaceFileLive } from '../../adapters/filesystem-workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { decodeLocalSessionCommandResponse } from '../../session-host/local-session-client-response'
import {
  encodeLocalSessionFrame,
  LocalSessionFrameDecoder,
} from '../../session-host/local-session-framing'
import { LocalSessionMachineStreams } from '../../session-host/local-session-machine-streams'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'
import { fromWorkspaceFileReadWire } from '../../utils/workspace-file-read-wire'
import type { HostMachineConnection } from '../host-machine-connection'
import { NoopTerminalEventSinkLayer, NoopTerminalServiceLayer } from './terminal-service-test-layer'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'
import type { dispatchHostUiWorkspaceFilesOperation } from '../host-ui-workspace-files-dispatcher'

/**
 * The Session Host's workspace file channels over the real file service on a temporary folder,
 * each answer framed, decoded and turned back as the desktop app receives it. It runs in the Node
 * integration run too (`test:node-runtime:integration:raw`), where V8, not Bun, checks the
 * strings: a large preview crosses as base64.
 */

const trash = vi.hoisted(() => {
  const items: string[] = []
  return { directory: '', items }
})

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  shell: {
    /** The operating system's Trash: the item moves into a folder of its own. */
    trashItem: async (target: string) => {
      trash.items.push(target)
      await fs.rename(target, path.join(trash.directory, path.basename(target)))
    },
  },
}))

/** An image preview past the 8 MiB frame, so its answer crosses in chunks (about 16 MiB base64). */
const IMAGE_BYTES = 12 * 1024 * 1024

let root = ''
let projectRoot = ''

type WorkspaceFilesHostServices = Effect.Services<
  ReturnType<typeof dispatchHostUiWorkspaceFilesOperation>
>

/** Every Host service the workspace file channels reach; a new one fails to compile here. */
function services() {
  const layer: Layer.Layer<WorkspaceFilesHostServices> = Layer.mergeAll(
    FilesystemWorkspaceFileLive,
    Layer.succeed(
      WorkspaceProjectAuthorization,
      WorkspaceProjectAuthorization.of({
        authorize: (projectPath) => validateAuthorizedProjectPath(projectPath, [projectRoot]),
      }),
    ),
  )
  return layer
}

/** The answer as the desktop app reads it off its socket: framed, decoded, bytes again. */
function overTheSocket(requestId: string, response: unknown) {
  const frame = encodeLocalSessionFrame({
    kind: 'response',
    requestId,
    payload: { contract: 'host-ui-v1', response },
  })
  const [value] = [...new LocalSessionFrameDecoder().push(frame)]
  const decoded = decodeLocalSessionCommandResponse(value, requestId)
  if (decoded.contract !== 'host-ui-v1') throw new Error('Not a Host UI answer.')
  const { result } = decoded.response
  return fromWorkspaceFileReadWire(result.kind === 'value' ? result.value : undefined)
}

async function call(channel: HostBackedGuiChannel, args: readonly unknown[]) {
  const requestId = `request-${channel}`
  const effect = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
    request: {
      contractVersion: 1,
      requestId,
      channel,
      args: args.map((value) => ({ kind: 'value' as const, value })),
    },
  }).pipe(Effect.provide(services()))
  // The dispatcher's type names every area's services; these channels reach only `services`.
  const answer = await Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
  return overTheSocket(requestId, answer.response)
}

function file(relativePath: string) {
  return path.join(projectRoot, relativePath)
}

async function put(relativePath: string, content: string | Uint8Array) {
  await fs.mkdir(path.dirname(file(relativePath)), { recursive: true })
  await fs.writeFile(file(relativePath), content)
}

function exists(target: string) {
  return fs.stat(target).then(
    () => true,
    () => false,
  )
}

const UTF16_BOM = Buffer.from([0xff, 0xfe])
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])
const image = randomBytes(IMAGE_BYTES)

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-workspace-files-')))
  projectRoot = path.join(root, 'project')
  trash.directory = path.join(root, 'Trash')
  await fs.mkdir(projectRoot)
  await fs.mkdir(trash.directory)
})

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

interface Row {
  readonly name: string
  readonly files: Readonly<Record<string, string | Uint8Array>>
  readonly channel: HostBackedGuiChannel
  readonly args: () => Promise<readonly unknown[]>
  readonly expectAnswer: (answer: unknown) => Promise<void>
}

const rows: Row[] = [
  {
    name: 'a UTF-16LE text with a BOM and CRLF',
    files: { 'utf16.txt': Buffer.concat([UTF16_BOM, Buffer.from('one\r\ntwo\r\n', 'utf16le')]) },
    channel: 'workspace-files:read',
    args: async () => [projectRoot, 'utf16.txt'],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({
        previewKind: 'text',
        content: 'one\ntwo\n',
        fidelity: { encoding: 'utf-16le', lineEnding: 'crlf' },
      })
    },
  },
  {
    name: 'a UTF-8 text with a BOM',
    files: { 'bom.txt': Buffer.concat([UTF8_BOM, Buffer.from('héllo\n', 'utf8')]) },
    channel: 'workspace-files:read',
    args: async () => [projectRoot, 'bom.txt'],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({
        previewKind: 'text',
        content: 'héllo\n',
        fidelity: { encoding: 'utf-8-bom', lineEnding: 'lf' },
      })
    },
  },
  {
    name: 'a 12 MiB image preview, as bytes again',
    files: { 'large.png': image },
    channel: 'workspace-files:read',
    args: async () => [projectRoot, 'large.png'],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ previewKind: 'image', size: IMAGE_BYTES })
      const data = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Uint8Array }))(answer).data
      expect(Buffer.from(data).equals(image)).toBe(true)
    },
  },
  {
    name: 'a page of a text',
    files: { 'paged.txt': 'abcdefghij\n' },
    channel: 'workspace-files:read-page',
    args: async () => [projectRoot, 'paged.txt', 2, 4],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ path: 'paged.txt', offset: 2, content: 'cdef' })
    },
  },
  {
    name: 'a save',
    files: { 'saved.ts': 'before\n' },
    channel: 'workspace-files:write',
    args: async () => {
      const read = await call('workspace-files:read', [projectRoot, 'saved.ts'])
      const { revision } = Schema.decodeUnknownSync(Schema.Struct({ revision: Schema.String }))(
        read,
      )
      return [
        {
          projectPath: projectRoot,
          path: 'saved.ts',
          content: 'after\n',
          expectedRevision: revision,
        },
      ]
    },
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ status: 'saved' })
      await expect(fs.readFile(file('saved.ts'), 'utf8')).resolves.toBe('after\n')
    },
  },
  {
    name: 'a new file',
    files: {},
    channel: 'workspace-files:create-entry',
    args: async () => [{ projectPath: projectRoot, path: 'created.ts', kind: 'file' }],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ path: 'created.ts' })
      await expect(exists(file('created.ts'))).resolves.toBe(true)
    },
  },
  {
    name: 'a rename',
    files: { 'old-name.ts': 'x' },
    channel: 'workspace-files:move-entry',
    args: async () => [
      { projectPath: projectRoot, path: 'old-name.ts', targetPath: 'new-name.ts' },
    ],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ path: 'new-name.ts' })
      await expect(fs.readFile(file('new-name.ts'), 'utf8')).resolves.toBe('x')
      await expect(exists(file('old-name.ts'))).resolves.toBe(false)
    },
  },
  {
    name: 'a move to the Trash',
    files: { 'unwanted.ts': 'x' },
    channel: 'workspace-files:trash-entry',
    args: async () => [{ projectPath: projectRoot, path: 'unwanted.ts' }],
    expectAnswer: async (answer) => {
      expect(answer).toMatchObject({ path: 'unwanted.ts' })
      expect(trash.items).toEqual([file('unwanted.ts')])
      await expect(exists(path.join(trash.directory, 'unwanted.ts'))).resolves.toBe(true)
    },
  },
]

describe('workspace files through the Session Host and its socket', () => {
  it.each(rows)('answers $name', async (row) => {
    for (const [relativePath, content] of Object.entries(row.files)) {
      await put(relativePath, content)
    }

    const answer = await call(row.channel, await row.args())

    await row.expectAnswer(answer)
  })

  it('streams a change to a watched folder through real machine stream credit', async () => {
    const events: WorkspaceFilesChangedEvent[] = []
    const streams = new LocalSessionMachineStreams(async (frame) => {
      // As the desktop app reads a stream frame: checked, then its credit returned.
      const value: unknown = JSON.parse(frame.json)
      if (!Schema.is(localSessionStreamFrameSchema)(value)) throw new Error('Not a stream frame.')
      if (isMachineStreamEvent('workspace-files-changed', value.data.event)) {
        events.push(value.data.event)
      }
      queueMicrotask(() =>
        streams.acknowledge(value.streamId, { kind: 'received', through: value.seq }),
      )
    })
    const connection: HostMachineConnection = {
      connectionId: 'desktop-connection',
      openStream: (options) => streams.open(options),
      onClose: () => () => undefined,
    }
    const machine = (channel: string, value: string) =>
      Effect.runPromise(
        dispatchHostMachineRequest({
          caller: { callerId: 'gui:local-user' },
          channel,
          args: [{ kind: 'value', value }],
          context: { connection, negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION },
        }).pipe(
          Effect.provide(
            Layer.mergeAll(services(), NoopTerminalServiceLayer, NoopTerminalEventSinkLayer),
          ),
        ),
      )

    const { result } = await machine('workspace-files:watch', projectRoot)
    const { streamId } = Schema.decodeUnknownSync(
      Schema.Struct({ streamId: Schema.String, workingPath: Schema.String }),
    )(result.kind === 'value' ? result.value : null)
    await put('watched/changed.ts', 'x')

    await vi.waitFor(
      () =>
        expect(
          events.some(
            (event) =>
              event.overflow || event.paths.some((changed) => changed.includes('changed.ts')),
          ),
        ).toBe(true),
      { timeout: 10_000, interval: 50 },
    )
    expect(events[0]?.workingPath).toBe(projectRoot)
    await machine('workspace-files:unwatch', streamId)
    streams.close()
  })
})
