import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { editFrontmatter } from '../comb-frontmatter-edit'

/** Frontmatter as Obsidian and other tools leave it: comments, folding, lists, nested keys. */
const FOREIGN = [
  'type: Note',
  'description: >-',
  '  Answers in Spanish,',
  '  even when asked in English.',
  'tags:',
  '  - language   # set in Obsidian',
  'aliases: [spanish, idioma]',
  'generated:',
  '  by: openwaggle/agent',
  "  at: '2026-12-15T09:00:00Z'",
  '  x-acme-run: r-17',
  'x-openwaggle-load: always   # pinned',
  'stale_after: 2027-01-01',
  '',
].join('\n')

describe('editing a note’s frontmatter', () => {
  it('changes only the values it sets, and keeps every other byte', () => {
    const edited = editFrontmatter(FOREIGN, [
      { path: ['x-openwaggle-load'], value: 'on-demand' },
      { path: ['generated', 'at'], value: '2026-12-16T10:00:00.000Z' },
    ])

    expect(edited).toBe(
      FOREIGN.replace('load: always   # pinned', 'load: on-demand   # pinned').replace(
        "at: '2026-12-15T09:00:00Z'",
        'at: 2026-12-16T10:00:00.000Z',
      ),
    )
  })

  it('leaves a value that already means the same alone, however it is written', () => {
    const edited = editFrontmatter(FOREIGN, [
      {
        path: ['generated', 'at'],
        value: '2026-12-15T09:00:00.000Z',
        same: (existing) =>
          typeof existing === 'string' && Date.parse(existing) === Date.UTC(2026, 11, 15, 9),
      },
      { path: ['x-openwaggle-load'], value: 'always' },
    ])

    expect(edited).toBe(FOREIGN)
  })

  it('replaces a folded value, adds missing keys at their level, and removes keys', () => {
    const edited = editFrontmatter(FOREIGN, [
      { path: ['description'], value: 'Answers in Spanish: always.' },
      { path: ['generated', 'x-openwaggle-note'], value: 'n_1' },
      { path: ['x-openwaggle-expires'], value: '2027-02-01T00:00:00.000Z' },
      { path: ['tags'] },
    ])

    expect(parse(edited)).toEqual({
      type: 'Note',
      description: 'Answers in Spanish: always.',
      aliases: ['spanish', 'idioma'],
      generated: {
        by: 'openwaggle/agent',
        at: '2026-12-15T09:00:00Z',
        'x-acme-run': 'r-17',
        'x-openwaggle-note': 'n_1',
      },
      'x-openwaggle-load': 'always',
      stale_after: '2027-01-01',
      'x-openwaggle-expires': '2027-02-01T00:00:00.000Z',
    })
    expect(edited).toContain('aliases: [spanish, idioma]\n')
    expect(edited).toContain('x-openwaggle-load: always   # pinned\n')
  })

  it('still keeps every key when a flow mapping makes splicing unsafe', () => {
    const flow =
      'type: Note\ngenerated: { by: human:ana, at: 2026-12-15T09:00:00Z, x-k: v }\nx-a: 1\n'

    const edited = editFrontmatter(flow, [{ path: ['generated', 'by'], value: 'openwaggle/agent' }])

    expect(parse(edited)).toEqual({
      type: 'Note',
      generated: { by: 'openwaggle/agent', at: '2026-12-15T09:00:00Z', 'x-k': 'v' },
      'x-a': 1,
    })
  })
})
