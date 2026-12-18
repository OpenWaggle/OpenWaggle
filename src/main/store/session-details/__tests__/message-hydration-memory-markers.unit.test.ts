import {
  OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE,
  OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
} from '@shared/constants/memory'
import type { NotesChangedUpdate } from '@shared/types/memory'
import { describe, expect, it } from 'vitest'
import { buildSessionNodes } from '../../sessions/node-hydration'
import { hydrateSessionMessages } from '../message-hydration'
import type { SessionNodeRow } from '../types'

function row(overrides: Partial<SessionNodeRow> & Pick<SessionNodeRow, 'id'>) {
  return {
    session_id: 'session-1',
    parent_id: null,
    pi_entry_type: 'message',
    kind: 'user_message',
    role: 'user',
    timestamp_ms: 1,
    content_json: '{"parts":[{"type":"text","text":"Hello"}]}',
    metadata_json: '{}',
    branch_hint_id: null,
    path_depth: 0,
    created_order: 1,
    ...overrides,
  } satisfies SessionNodeRow
}

function customEntry(id: string, parentId: string | null, customType: string, data: unknown) {
  return row({
    id,
    parent_id: parentId,
    pi_entry_type: 'custom',
    kind: 'custom',
    role: null,
    content_json: JSON.stringify({ customType, data }),
  })
}

const update: NotesChangedUpdate = {
  kind: 'notes-changed',
  updateId: 'nu_1',
  added: [
    {
      noteId: 'n_1',
      scope: 'personal',
      text: 'Uses metric units',
      origin: { kind: 'session', sessionId: 'chat-2' },
    },
  ],
  changed: [],
  removed: [],
  counts: { added: 1, changed: 0, removed: 0 },
}

const loadedOpening = {
  text: '## Personal notes (Memory)\n\n- [n_1] Answers in Spanish',
  notes: [{ scope: 'personal', noteId: 'n_1', text: 'Answers in Spanish' }],
  sets: [{ scope: 'personal', loaded: 1, overLimit: 2 }],
}

describe('Memory markers in the transcript (#622 decision 20)', () => {
  it('shows the notes an opening loaded, a delivered change and an unavailable Run as markers', () => {
    const rows = [
      row({
        id: 'update',
        pi_entry_type: 'custom_message',
        kind: 'custom',
        role: null,
        content_json: JSON.stringify({
          customType: OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
          content: '## Notes changed (Memory)',
          display: true,
          details: { updateIds: ['nu_1'], updates: [update] },
        }),
        metadata_json: JSON.stringify({
          customType: OPENWAGGLE_MEMORY_UPDATE_CUSTOM_TYPE,
          display: true,
        }),
      }),
      customEntry('opening', 'update', OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE, loadedOpening),
      customEntry('unavailable', 'opening', OPENWAGGLE_MEMORY_UNAVAILABLE_CUSTOM_TYPE, {
        reason: 'The notes folder /notes does not exist.',
        openingKept: true,
      }),
      row({ id: 'prompt', parent_id: 'unavailable' }),
    ]

    const messages = hydrateSessionMessages(rows)

    // The unavailable warning moves below the prompt it was stored before: above the reply.
    expect(messages.map((message) => message.metadata?.memory)).toEqual([
      { kind: 'changed', updates: [update] },
      { kind: 'loaded', notes: loadedOpening.notes, sets: loadedOpening.sets },
      undefined,
      {
        kind: 'unavailable',
        reason: 'The notes folder /notes does not exist.',
        openingKept: true,
      },
    ])
    expect(messages[0]?.parts).toEqual([{ type: 'text', text: 'Notes changed · 1 added' }])
    expect(messages[1]?.parts).toEqual([{ type: 'text', text: '1 Personal note loaded' }])
    const nodes = buildSessionNodes(rows)
    // The Session tree labels each marker by its text.
    expect(nodes.map((node) => [node.id, node.message?.parts[0]])).toEqual([
      ['update', { type: 'text', text: 'Notes changed · 1 added' }],
      ['opening', { type: 'text', text: '1 Personal note loaded' }],
      [
        'unavailable',
        { type: 'text', text: 'Memory unavailable: The notes folder /notes does not exist.' },
      ],
      ['prompt', { type: 'text', text: 'Hello' }],
    ])
  })

  it('leaves out an opening that loaded nothing, and one stored before it kept its notes', () => {
    const rows = [
      customEntry('empty', null, OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE, {
        text: '',
        notes: [],
        sets: [{ scope: 'personal', loaded: 0, overLimit: 0 }],
      }),
      customEntry('older', 'empty', OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE, { text: '- [n_1] A' }),
      row({ id: 'prompt', parent_id: 'older' }),
    ]

    expect(hydrateSessionMessages(rows).map((message) => String(message.id))).toEqual(['prompt'])
    const nodes = buildSessionNodes(rows)
    expect(nodes.map((node) => node.id)).toEqual(['prompt'])
    expect(nodes[0]?.parentId).toBeNull()
  })

  it('shows an opening that left every note out over the limit', () => {
    const rows = [
      customEntry('opening', null, OPENWAGGLE_MEMORY_OPENING_CUSTOM_TYPE, {
        text: '',
        notes: [],
        sets: [{ scope: 'personal', loaded: 0, overLimit: 3 }],
      }),
    ]

    expect(hydrateSessionMessages(rows)[0]?.metadata).toEqual({
      memory: {
        kind: 'loaded',
        notes: [],
        sets: [{ scope: 'personal', loaded: 0, overLimit: 3 }],
      },
    })
  })
})
