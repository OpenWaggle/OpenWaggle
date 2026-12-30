import { safeDecodeUnknown } from '@shared/schema'
import { agentTransportUserMessageSchema } from '@shared/schemas/agent-transport-user-message'
import { messageMetadataSchema } from '@shared/schemas/message'
import { describe, expect, it } from 'vitest'
import {
  type ResolveMessageSenderOriginInput,
  resolveMessageSenderOrigin,
} from '../message-sender-origin'

describe('resolveMessageSenderOrigin', () => {
  it.each([
    ['desktop user', { callerId: 'gui:local-user' }, undefined],
    ['missing caller', { callerId: null }, undefined],
    ['blank caller', { callerId: '   ' }, undefined],
    [
      'Hive Queen',
      { callerId: 'session-agent:root-1:run-1', targetHiveRootSessionId: 'root-1' },
      { kind: 'queen', sessionId: 'root-1' },
    ],
    [
      'named Worker',
      {
        callerId: 'session-agent:worker-1:run-2',
        targetHiveRootSessionId: 'root-1',
        senderSession: { title: 'api-refactor', isWorker: true },
      },
      { kind: 'worker', sessionId: 'worker-1', label: 'api-refactor' },
    ],
    [
      'untitled Worker',
      {
        callerId: 'session-agent:worker-2:run-2',
        senderSession: { title: '  ', isWorker: true },
      },
      { kind: 'worker', sessionId: 'worker-2' },
    ],
    [
      'another named Session',
      {
        callerId: 'session-agent:other-1:run-3',
        targetHiveRootSessionId: 'root-1',
        senderSession: { title: 'Release prep', isWorker: false },
      },
      { kind: 'session', sessionId: 'other-1', label: 'Release prep' },
    ],
    ['local CLI machine caller', { callerId: 'local-user:laptop' }, { kind: 'cli' }],
    ['bare local-user fallback', { callerId: 'local-user' }, undefined],
    ['app update caller', { callerId: 'local-user:app-update' }, undefined],
    ['host restart caller', { callerId: 'local-user:host-restart' }, undefined],
    ['host shutdown caller', { callerId: 'local-user:host-shutdown' }, undefined],
    ['cutover caller', { callerId: 'local-user:cutover' }, undefined],
    [
      'named CLI profile',
      { callerId: 'profile:prof-1', profileName: 'ci-bot' },
      { kind: 'cli-profile', label: 'ci-bot' },
    ],
    ['unnamed CLI profile', { callerId: 'profile:prof-1' }, { kind: 'cli-profile' }],
    ['transient MCP client', { callerId: 'transient-mcp:digest-1' }, { kind: 'mcp' }],
  ] as const satisfies readonly (readonly [string, ResolveMessageSenderOriginInput, unknown])[])(
    'classifies %s',
    (_name, input, expected) => {
      expect(resolveMessageSenderOrigin(input)).toEqual(expected)
    },
  )

  it('preserves sender through message and transport Effect schemas', () => {
    const sender = { kind: 'worker' as const, label: 'api-refactor', sessionId: 'worker-1' }
    const metadataDecoded = safeDecodeUnknown(messageMetadataSchema, { sender })
    expect(metadataDecoded.success).toBe(true)
    if (metadataDecoded.success) {
      expect(metadataDecoded.data.sender).toEqual(sender)
    }

    const transportDecoded = safeDecodeUnknown(agentTransportUserMessageSchema, {
      parts: [{ type: 'text', text: 'hello' }],
      sessionNodeCreatedOrder: 0,
      sender,
    })
    expect(transportDecoded.success).toBe(true)
    if (transportDecoded.success) {
      expect(transportDecoded.data.sender).toEqual(sender)
    }

    const oversized = resolveMessageSenderOrigin({
      callerId: 'session-agent:worker-1:run-2',
      senderSession: { title: 'x'.repeat(200), isWorker: true },
    })
    expect(oversized?.label).toHaveLength(120)
    expect(
      safeDecodeUnknown(messageMetadataSchema, {
        sender: { kind: 'worker', label: 'x'.repeat(200) },
      }).success,
    ).toBe(false)
  })
})
