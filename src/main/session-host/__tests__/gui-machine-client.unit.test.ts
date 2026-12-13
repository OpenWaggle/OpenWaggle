import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuiMachineConnectionHooks } from '../gui-machine-connection'

interface ConstructedConnection {
  readonly hooks: GuiMachineConnectionHooks
  readonly acknowledge: ReturnType<typeof vi.fn>
  readonly close: ReturnType<typeof vi.fn>
}

const { constructed } = vi.hoisted(() => {
  const list: ConstructedConnection[] = []
  return { constructed: list }
})

vi.mock('../gui-machine-connection', () => ({
  GuiMachineConnection: class {
    readonly acknowledge = vi.fn()
    readonly close = vi.fn()
    constructor(_client: unknown, hooks: GuiMachineConnectionHooks) {
      constructed.push({ hooks, acknowledge: this.acknowledge, close: this.close })
    }
  },
}))

import {
  acknowledgeGuiMachineStream,
  configureGuiMachineConnection,
  onGuiMachineReconnected,
  onGuiMachineStream,
} from '../gui-machine-client'

const client = {
  paths: {
    stateRoot: '/state',
    legacyDatabasePath: '/state/legacy.sqlite',
    databasePath: '/state/host.sqlite',
    recoveryDatabasePath: '/state/recovery.sqlite',
    credentialPath: '/state/credential',
    endpoint: '/state/host.sock',
    endpointDirectory: '/state',
    endpointCapabilityPath: null,
  },
  clientVersion: 'test',
}

describe('GUI machine client', () => {
  beforeEach(() => {
    configureGuiMachineConnection(null)
    constructed.length = 0
  })

  // The Host drops every stream of a closed connection, so owners must open theirs again.
  it('reports a reconnect after the first connect, not the first connect itself', () => {
    const reconnected = vi.fn()
    const stop = onGuiMachineReconnected(reconnected)
    configureGuiMachineConnection(client)
    const hooks = constructed[0]?.hooks

    hooks?.onConnected()
    expect(reconnected).not.toHaveBeenCalled()
    hooks?.onConnected()
    expect(reconnected).toHaveBeenCalledOnce()
    stop()
    hooks?.onConnected()
    expect(reconnected).toHaveBeenCalledOnce()
  })

  it('hands each stream event to the handler of its kind and keeps going after one throws', () => {
    const terminal = vi.fn(() => {
      throw new Error('handler failed')
    })
    const files = vi.fn()
    onGuiMachineStream('terminal-event', terminal)
    const stopFiles = onGuiMachineStream('workspace-files-changed', files)
    configureGuiMachineConnection(client)
    const hooks = constructed[0]?.hooks
    const output = {
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      event: { type: 'closed' },
      surfaces: ['1.0'],
    }
    const changed = { workingPath: '/project', paths: [], overflow: true }

    hooks?.onStream('terminal-event', 'stream-1', output)
    hooks?.onStream('workspace-files-changed', 'stream-2', changed)
    stopFiles()
    hooks?.onStream('workspace-files-changed', 'stream-2', changed)

    expect(terminal).toHaveBeenCalledWith('stream-1', output)
    expect(files).toHaveBeenCalledOnce()
  })

  it('drops a stream event that does not match its kind', () => {
    const terminal = vi.fn()
    onGuiMachineStream('terminal-event', terminal)
    configureGuiMachineConnection(client)

    constructed[0]?.hooks.onStream('terminal-event', 'stream-1', { type: 'output' })

    expect(terminal).not.toHaveBeenCalled()
  })

  it('sends owner acknowledgements on the attached connection and closes it on detach', () => {
    const ack = {
      kind: 'terminal-output',
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      outputGeneration: 1,
      endOffset: 10,
    } as const
    acknowledgeGuiMachineStream('stream-1', ack)
    configureGuiMachineConnection(client)
    acknowledgeGuiMachineStream('stream-1', ack)
    configureGuiMachineConnection(null)

    expect(constructed[0]?.acknowledge).toHaveBeenCalledOnce()
    expect(constructed[0]?.acknowledge).toHaveBeenCalledWith('stream-1', ack)
    expect(constructed[0]?.close).toHaveBeenCalledOnce()
  })
})
