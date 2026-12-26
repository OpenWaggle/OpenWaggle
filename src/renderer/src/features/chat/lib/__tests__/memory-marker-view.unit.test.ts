import type { MemoryTranscriptMarker, NotesChangedUpdate } from '@shared/types/memory'
import { describe, expect, it } from 'vitest'
import {
  loadedNotesLabel,
  noteOriginLabel,
  notesChangedEntries,
  notesChangedLabel,
} from '../memory-marker-view'

type Loaded = Extract<MemoryTranscriptMarker, { kind: 'loaded' }>

function loaded(personal: number, project: number, overLimit = 0) {
  const notes = [
    ...Array.from({ length: personal }, (_, index) => ({
      scope: 'personal' as const,
      noteId: `p${String(index)}`,
      text: `Personal ${String(index)}`,
    })),
    ...Array.from({ length: project }, (_, index) => ({
      scope: 'project' as const,
      noteId: `j${String(index)}`,
      text: `Project ${String(index)}`,
    })),
  ]
  const marker: Loaded = {
    kind: 'loaded',
    notes,
    sets: [{ scope: 'personal', loaded: personal, overLimit }],
  }
  return marker
}

function update(overrides: Partial<NotesChangedUpdate>) {
  const result: NotesChangedUpdate = {
    kind: 'notes-changed',
    updateId: 'u1',
    added: [],
    changed: [],
    removed: [],
    counts: { added: 0, changed: 0, removed: 0 },
    ...overrides,
  }
  return result
}

describe('loadedNotesLabel', () => {
  it.each([
    [loaded(5, 0), '5 Personal notes loaded'],
    [loaded(1, 0), '1 Personal note loaded'],
    [loaded(0, 2), '2 Project notes loaded'],
    [loaded(3, 1), '3 Personal and 1 Project note loaded'],
    [loaded(4, 0, 2), '4 Personal notes loaded · 2 over the limit'],
  ])('labels %#', (marker, label) => {
    expect(loadedNotesLabel(marker)).toBe(label)
  })
})

describe('notesChangedEntries', () => {
  it('strikes through no earlier title when only the text of a page changed', () => {
    const origin = { kind: 'unknown' as const }
    const page = { noteId: 'a', scope: 'personal' as const, text: 'Rules', origin }
    const changed = update({
      changed: [
        { ...page, previousText: 'Rules' },
        { ...page, noteId: 'b', previousText: 'Old rules' },
      ],
    })

    expect(
      notesChangedEntries({ kind: 'changed', updates: [changed] }).map(
        (entry) => entry.previousText,
      ),
    ).toEqual([undefined, 'Old rules'])
  })
})

describe('notesChangedLabel', () => {
  it('says where the notes changed and how', () => {
    const fromChat = update({
      added: [
        {
          scope: 'personal',
          noteId: 'n1',
          text: 'Uses metric units',
          origin: { kind: 'session', sessionId: 's-trip' },
        },
      ],
    })
    const fromSettings = update({
      changed: [
        {
          scope: 'personal',
          noteId: 'n2',
          text: 'Lives in Porto',
          previousText: 'Lives in Lisbon',
          origin: { kind: 'settings' },
        },
      ],
      removed: [{ scope: 'personal', noteId: 'n3', text: 'Old', origin: { kind: 'unknown' } }],
    })

    expect(notesChangedLabel({ kind: 'changed', updates: [fromChat] })).toBe(
      'Notes changed in another Chat · 1 added',
    )
    expect(notesChangedLabel({ kind: 'changed', updates: [fromSettings] })).toBe(
      'Notes changed on the Memory page · 1 changed, 1 removed',
    )
    expect(notesChangedLabel({ kind: 'changed', updates: [fromChat, fromSettings] })).toBe(
      'Notes changed elsewhere · 1 added, 1 changed, 1 removed',
    )
    expect(
      notesChangedEntries({ kind: 'changed', updates: [fromSettings] }).map(
        (entry) => entry.change,
      ),
    ).toEqual(['changed', 'removed'])
  })
})

describe('noteOriginLabel', () => {
  const titles = new Map([['s-trip', 'Plan the Lisbon trip']])

  it.each([
    [{ kind: 'session', sessionId: 's-trip' } as const, 'From “Plan the Lisbon trip”'],
    [{ kind: 'session', sessionId: 's-gone' } as const, 'From a deleted Chat'],
    [{ kind: 'settings' } as const, 'From the Memory page'],
    [{ kind: 'unknown' } as const, null],
  ])('names %o', (origin, label) => {
    expect(noteOriginLabel(origin, titles)).toBe(label)
  })

  it('waits for the titles before naming a Chat', () => {
    expect(noteOriginLabel({ kind: 'session', sessionId: 's-trip' }, null)).toBeNull()
  })
})
