import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownOrThrow } from '@shared/schema'
import { isMachineStreamEvent } from '@shared/schemas/local-session-machine'
import {
  type DesktopRelayAttachment,
  desktopRelayAttachmentSchema,
} from '@shared/schemas/desktop-relay'
import { isMachineGuiChannel } from '@shared/types/host-ui-machine-channels/revision-35'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeNodeHostDesktopUi } from '../../adapters/node-host/node-host-desktop-ui'
import { makeDesktopRelayHub } from '../../application/desktop-relay'
import {
  dispatchDesktopRelayMachineOperation,
  isDesktopRelayMachineChannel,
} from '../../application/host-ui-desktop-relay-dispatcher'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { type DesktopRelayAppUi, makeDesktopRelayHandler } from '../desktop-relay-handler'
import { GuiMachineConnection } from '../gui-machine-connection'
import { openLocalSessionConnection } from '../local-session-client-connection'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'

const HOST_INSTANCE = 'host-current'
const PAGE = 'https://auth.example/sign-in'

describe('the desktop relay over a real machine connection (ADR 0090)', () => {
  let temporaryRoot = ''
  let handle: LocalSessionServerHandle | null = null
  let machine: GuiMachineConnection | null = null

  afterEach(async () => {
    machine?.close()
    machine = null
    if (handle) await handle.close()
    handle = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function hostWithApp(ui: DesktopRelayAppUi) {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-relay-'))
    const credentialPath = path.join(temporaryRoot, 'credential')
    await fs.writeFile(credentialPath, 'a'.repeat(43))
    const paths: LocalSessionHostPaths = {
      stateRoot: temporaryRoot,
      legacyDatabasePath: path.join(temporaryRoot, 'legacy.sqlite'),
      databasePath: path.join(temporaryRoot, 'host.sqlite'),
      recoveryDatabasePath: path.join(temporaryRoot, 'recovery.sqlite'),
      credentialPath,
      endpoint: path.join(temporaryRoot, 'host.sock'),
      endpointDirectory: temporaryRoot,
      endpointCapabilityPath: null,
    }
    const hub = makeDesktopRelayHub()
    handle = await listenLocalSessionServer(paths.endpoint, {
      hostInstanceId: HOST_INSTANCE,
      eventHub: new SessionHostEventHub({ hostInstanceId: HOST_INSTANCE }),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
      authenticate: async () => ({ callerId: 'gui:local-user' }),
      dispatch: async () => ({}),
      dispatchMachine: async ({ channel, args, connection }) => {
        if (!isMachineGuiChannel(channel) || !isDesktopRelayMachineChannel(channel)) {
          throw new Error(`Unexpected channel ${channel}`)
        }
        const values = args.map((argument) =>
          argument.kind === 'undefined' ? undefined : argument.value,
        )
        const result: unknown = await Effect.runPromise(
          dispatchDesktopRelayMachineOperation(
            channel,
            values,
            { connection, negotiatedRevision: 0 },
            { hub, hostInstanceId: () => HOST_INSTANCE },
          ),
        )
        return {
          contract: 'machine-v1',
          channel,
          result:
            result === undefined
              ? { kind: 'undefined' }
              : { kind: 'value', value: toHostUiJsonValue(result) },
        }
      },
    })
    let attachment: Promise<DesktopRelayAttachment | null> = Promise.resolve(null)
    const relayHandler = makeDesktopRelayHandler({
      ui,
      attachment: () => attachment,
      // The Host settles on the answer before it replies; the test may close before the reply.
      answer: async (answer) => {
        await machine?.request('desktop-relay:answer', 'desktop-relay', [answer]).catch(() => null)
      },
    })
    machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      {
        onStream: (kind, streamId, event) => {
          if (kind === 'desktop-relay-request' && isMachineStreamEvent(kind, event)) {
            void relayHandler(streamId, event)
          }
        },
        onConnected: () => undefined,
      },
      {
        open: openLocalSessionConnection,
        refreshPaths: async (current) => current,
        wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
      },
    )
    const attaching = machine
      .request('desktop-relay:attach', 'desktop-relay', [])
      .then((value) => decodeUnknownOrThrow(desktopRelayAttachmentSchema, value))
    attachment = attaching
    await attaching
    const writeStandardError = vi.fn<(text: string) => void>()
    return { host: makeNodeHostDesktopUi({ writeStandardError, relay: hub }), writeStandardError }
  }

  function appUi() {
    return {
      openExternal: vi.fn(() => Promise.resolve()),
      showItemInFolder: vi.fn(),
      openInExternalEditor: vi.fn(() => Promise.resolve()),
      openDesktopApp: vi.fn(() => Promise.resolve()),
      showNativeNotification: vi.fn(() => ({ close: vi.fn() })),
      removeDeliveredNativeNotification: vi.fn(),
    } satisfies DesktopRelayAppUi
  }

  it('has the attached app open a page, reveal an item and open an editor', async () => {
    const ui = appUi()
    const { host, writeStandardError } = await hostWithApp(ui)
    const file = path.join(await fs.realpath(temporaryRoot), 'credential')

    await host.openExternal(PAGE)
    await host.showItemInFolder(file)
    await host.openInExternalEditor({ editor: 'zed', filePath: file, line: 2, column: 4 })

    expect(ui.openExternal).toHaveBeenCalledWith(PAGE)
    expect(ui.showItemInFolder).toHaveBeenCalledWith(file)
    expect(ui.openInExternalEditor).toHaveBeenCalledWith({
      editor: 'zed',
      filePath: file,
      line: 2,
      column: 4,
    })
    expect(writeStandardError).not.toHaveBeenCalled()
  })

  it('carries an app refusal back as the sentence the Host refuses with', async () => {
    const ui = appUi()
    ui.openInExternalEditor.mockRejectedValue(new Error('Zed is not available on this machine.'))
    const { host } = await hostWithApp(ui)
    const file = path.join(await fs.realpath(temporaryRoot), 'credential')

    await expect(host.openInExternalEditor({ editor: 'zed', filePath: file })).rejects.toThrow(
      'Zed is not available on this machine.',
    )
  })
})
