import { TERMINAL } from '@shared/constants/resource-limits'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  hostOperation,
  resetTerminalOperationTest,
  serviceMocks,
} from './host-terminal-operations-test-harness'

describe('Host terminal input operations', () => {
  beforeEach(resetTerminalOperationTest)

  it('terminal:write writes valid input through the service', async () => {
    const handler = hostOperation('terminal:write')
    const maxInput = 'x'.repeat(TERMINAL.MAX_INPUT_BYTES)

    await expect(handler('session-1', 'main', 'echo hello')).resolves.toEqual({
      status: 'queued',
      acceptedBytes: 10,
    })
    await handler('session-1', 'main', maxInput)

    expect(serviceMocks.write).toHaveBeenCalledWith('session-1', 'main', 'echo hello')
    expect(serviceMocks.write).toHaveBeenCalledWith('session-1', 'main', maxInput)
    expect(serviceMocks.write).toHaveBeenCalledTimes(2)
  })

  it('terminal:write validates and acknowledges an idempotent input identity', async () => {
    const handler = hostOperation('terminal:write')
    const identity = { generation: 'renderer-generation-a', sequence: 7 }

    await expect(handler('session-1', 'main', 'echo hello', identity)).resolves.toEqual({
      status: 'queued',
      acceptedBytes: 10,
      identity,
    })

    expect(serviceMocks.write).toHaveBeenCalledWith('session-1', 'main', 'echo hello', identity)
  })

  it('terminal:write accepts one larger atomic Project Action with an idempotent intent', async () => {
    const handler = hostOperation('terminal:write')
    const identity = { generation: 'renderer-generation-a', sequence: 8 }
    const intent = { kind: 'project-action', executionId: 'action-1' }
    const command = `${'🙂'.repeat(8_192)}\r`

    await expect(handler('session-1', 'main', command, identity, intent)).resolves.toEqual({
      status: 'queued',
      acceptedBytes: command.length,
      identity,
    })

    expect(serviceMocks.write).toHaveBeenCalledWith('session-1', 'main', command, identity, intent)
  })

  it('terminal:write preserves the native record incarnation through decoding and acknowledgment', async () => {
    const handler = hostOperation('terminal:write')
    const identity = { generation: 'renderer-a', sequence: 0, incarnation: 'native-record-a' }

    await expect(handler('session-1', 'main', 'echo hello', identity)).resolves.toEqual({
      status: 'queued',
      acceptedBytes: 10,
      identity,
    })
    expect(serviceMocks.write).toHaveBeenCalledWith('session-1', 'main', 'echo hello', identity)
  })

  it.each(['', 'x'.repeat(TERMINAL.INPUT_GENERATION_MAX_LENGTH + 1), null, 1])(
    'terminal:write rejects invalid incarnation %# before invoking the service',
    async (incarnation) => {
      const handler = hostOperation('terminal:write')
      await expect(
        handler('session-1', 'main', 'echo hello', {
          generation: 'renderer-a',
          sequence: 0,
          incarnation,
        }),
      ).rejects.toThrow()
      expect(serviceMocks.write).not.toHaveBeenCalled()
    },
  )

  it('terminal:write requires identity for semantic input and rejects invalid intents', async () => {
    const handler = hostOperation('terminal:write')
    const identity = { generation: 'renderer-generation-a', sequence: 8 }

    await expect(
      handler('session-1', 'main', 'pnpm test\r', undefined, {
        kind: 'project-action',
        executionId: 'action-1',
      }),
    ).rejects.toThrow('idempotency identity')
    await expect(
      handler('session-1', 'main', 'pnpm test\r', identity, {
        kind: 'project-action',
        executionId: '',
      }),
    ).rejects.toThrow()
    await expect(
      handler('session-1', 'main', 'pnpm test\r', identity, {
        kind: 'other',
        executionId: 'action-1',
      }),
    ).rejects.toThrow()

    expect(serviceMocks.write).not.toHaveBeenCalled()
  })

  it('terminal:write ignores oversized and empty input', async () => {
    const handler = hostOperation('terminal:write')
    const oversized = 'x'.repeat(TERMINAL.MAX_INPUT_BYTES + 1)

    await expect(handler('session-1', 'main', oversized)).resolves.toEqual({
      status: 'rejected',
      acceptedBytes: 0,
      reason: 'input-too-large',
    })
    await expect(handler('session-1', 'main', '')).resolves.toEqual({
      status: 'rejected',
      acceptedBytes: 0,
      reason: 'empty',
    })

    const actionSizedInput = `${'🙂'.repeat(8_192)}\r`
    await expect(handler('session-1', 'main', actionSizedInput)).resolves.toEqual({
      status: 'rejected',
      acceptedBytes: 0,
      reason: 'input-too-large',
    })

    expect(serviceMocks.write).not.toHaveBeenCalled()
  })

  it('releases queued input explicitly for an unknown shell', async () => {
    const handler = hostOperation('terminal:send-input-now')

    await expect(handler('session-1', 'main')).resolves.toEqual({
      status: 'released',
      releasedBytes: 12,
    })
    expect(serviceMocks.sendInputNow).toHaveBeenCalledWith('session-1', 'main')
  })

  it('preserves and validates the Send now incarnation before dispatch', async () => {
    const handler = hostOperation('terminal:send-input-now')
    await handler('session-1', 'main', 'native-record-a')
    expect(serviceMocks.sendInputNow).toHaveBeenCalledExactlyOnceWith(
      'session-1',
      'main',
      'native-record-a',
    )
    await expect(handler('session-1', 'main', '')).rejects.toThrow()
    expect(serviceMocks.sendInputNow).toHaveBeenCalledOnce()
  })

  it('migrates a draft terminal owner through the service', async () => {
    const handler = hostOperation('terminal:migrate-owner')

    await expect(handler('draft:/repo', 'session-1')).resolves.toEqual({
      terminalIds: ['main'],
    })
    expect(serviceMocks.migrateOwner).toHaveBeenCalledWith('draft:/repo', 'session-1')
  })

  it('terminal:close-all closes every terminal for a clean quit', async () => {
    await hostOperation('terminal:close-all')()

    expect(serviceMocks.closeAll).toHaveBeenCalledOnce()
  })

  it('propagates an unconfirmed terminal cleanup so app quit can stay fail-closed', async () => {
    const failure = new Error('terminal tree still alive')
    serviceMocks.closeAll.mockImplementationOnce(() => {
      throw failure
    })

    await expect(hostOperation('terminal:close-all')()).rejects.toThrow(failure.message)
  })
})
