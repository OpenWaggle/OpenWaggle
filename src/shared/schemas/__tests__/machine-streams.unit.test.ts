import type { MachineStreamAck, MachineStreamEvent } from '@shared/types/local-session-protocol'
import type { TerminalPaneEventPayload } from '@shared/types/terminal'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  isMachineStreamEvent,
  MACHINE_STREAM_KINDS,
  machineStreamAckSchema,
} from '../local-session-machine'
import { DESKTOP_RELAY_MACHINE_STREAMS } from '../machine-streams/desktop-relay'
import { TERMINAL_MACHINE_STREAMS } from '../machine-streams/terminal'
import { WORKSPACE_FILES_MACHINE_STREAMS } from '../machine-streams/workspace-files'
import { Schema } from '@shared/schema'

describe('Machine stream declarations', () => {
  it('folds every area declaration into the stream kinds, none shadowing another', () => {
    const declared = [
      ...Object.keys(TERMINAL_MACHINE_STREAMS),
      ...Object.keys(WORKSPACE_FILES_MACHINE_STREAMS),
      ...Object.keys(DESKTOP_RELAY_MACHINE_STREAMS),
    ]

    expect(MACHINE_STREAM_KINDS.toSorted()).toEqual(declared.toSorted())
    expect(new Set(declared).size).toBe(declared.length)
  })

  it('starts from the events the window already carries', () => {
    expectTypeOf<
      Omit<MachineStreamEvent<'terminal-event'>, 'surfaces'>
    >().toEqualTypeOf<TerminalPaneEventPayload>()
    expectTypeOf<
      MachineStreamEvent<'workspace-files-changed'>
    >().toEqualTypeOf<WorkspaceFilesChangedEvent>()
  })

  it('checks an event against the schema of its kind', () => {
    const output = {
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      event: { type: 'output', data: 'hi', outputGeneration: 1, startOffset: 0, endOffset: 2 },
      surfaces: ['4.0'],
    }

    expect(isMachineStreamEvent('terminal-event', output)).toBe(true)
    expect(isMachineStreamEvent('workspace-files-changed', output)).toBe(false)
    expect(isMachineStreamEvent('terminal-event', { ...output, event: { type: 'output' } })).toBe(
      false,
    )
    expect(isMachineStreamEvent('terminal-event', { ...output, surfaces: [] })).toBe(false)
    expect(isMachineStreamEvent('terminal-event', { ...output, surfaces: ['window'] })).toBe(false)
  })

  it('takes the credit acknowledgement and every area acknowledgement', () => {
    const terminalOutput: MachineStreamAck = {
      kind: 'terminal-output',
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      outputGeneration: 1,
      endOffset: 2,
    }

    expect(Schema.is(machineStreamAckSchema)({ kind: 'received', through: 3 })).toBe(true)
    expect(Schema.is(machineStreamAckSchema)(terminalOutput)).toBe(true)
    expect(Schema.is(machineStreamAckSchema)({ kind: 'unknown' })).toBe(false)
  })
})
