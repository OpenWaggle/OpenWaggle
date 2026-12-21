import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  browseExtensionDirectory,
  extensionDirectoryFilters,
  formatExtensionDirectoryCount,
  extensionDirectorySourceLabel,
} from '../browse'
import {
  type ExtensionDirectoryEntry,
  EXTENSIONS_DIRECTORY_SNAPSHOT_PATH,
  extensionDirectoryCategory,
  extensionDirectoryInstallSource,
} from '../contract'
import {
  parseExtensionDirectory,
  validateExtensionDirectory,
  withoutUnsafeCharacters,
} from '../validation'

function entry(overrides: Partial<ExtensionDirectoryEntry> & { readonly id: string }) {
  const value: ExtensionDirectoryEntry = {
    name: overrides.id,
    description: null,
    author: 'someone',
    category: 'workflow',
    version: '1.0.0',
    source: { kind: 'npm', packageName: overrides.id },
    repository: `https://github.com/someone/${overrides.id}`,
    stars: 0,
    monthlyDownloads: 0,
    updatedAt: '2026-12-01T00:00:00Z',
    publishedAt: '2026-01-01T00:00:00Z',
    label: null,
    ...overrides,
  }
  return value
}

function list(entries: readonly unknown[]) {
  return { formatVersion: 1, generatedAt: '2026-12-21T00:00:00Z', entries }
}

describe('validateExtensionDirectory', () => {
  it('accepts a well-formed list', () => {
    const value = list([
      entry({ id: 'vault', label: 'by-openwaggle' }),
      entry({ id: 'kanban', source: { kind: 'git', url: 'https://github.com/a/kanban' } }),
    ])
    expect(validateExtensionDirectory(value)).toEqual({ ok: true, value })
  })

  it.each([
    ['an unknown field', list([{ ...entry({ id: 'a' }), extra: 1 }]), 'entries[0].extra'],
    [
      'a second entry with the same id',
      list([entry({ id: 'a' }), entry({ id: 'a' })]),
      'entries[1].id',
    ],
    [
      'an unknown category',
      list([{ ...entry({ id: 'a' }), category: 'games' }]),
      'entries[0].category',
    ],
    [
      'a label that is a review',
      list([{ ...entry({ id: 'a' }), label: 'reviewed' }]),
      'entries[0].label',
    ],
    [
      'a repository that is not a web address',
      list([entry({ id: 'a', repository: 'file:///etc' })]),
      'entries[0].repository',
    ],
    [
      'a git source with credentials',
      list([entry({ id: 'a', source: { kind: 'git', url: 'https://user:pw@github.com/a/b' } })]),
      'entries[0].source.url',
    ],
    [
      'a git source with a shell character',
      list([entry({ id: 'a', source: { kind: 'git', url: "https://github.com/a/b';rm" } })]),
      'entries[0].source.url',
    ],
    [
      'a name of only control characters',
      list([entry({ id: 'a', name: '\u202E\u0007' })]),
      'entries[0].name',
    ],
    ['a negative star count', list([entry({ id: 'a', stars: -1 })]), 'entries[0].stars'],
    [
      'a date that is not UTC ISO',
      list([entry({ id: 'a', updatedAt: 'yesterday' })]),
      'entries[0].updatedAt',
    ],
    ['another format version', { ...list([]), formatVersion: 2 }, 'formatVersion'],
  ])('refuses %s', (_name, value, field) => {
    expect(validateExtensionDirectory(value)).toMatchObject({ ok: false, field })
  })

  // Round-3 review: author text reached Browse and the website with bidi overrides and controls.
  it('strips control and bidirectional characters from the name, description and author', () => {
    const value = list([
      entry({
        id: 'a',
        name: 'Safe\u202Etxt.exe',
        description: 'Line one\nline two\u0000',
        author: '\u2066mallory\u2069',
      }),
    ])
    expect(validateExtensionDirectory(value)).toMatchObject({
      ok: true,
      value: {
        entries: [{ name: 'Safetxt.exe', description: 'Line one line two', author: 'mallory' }],
      },
    })
  })

  it.each([
    ['a\u200Fb\u061Cc', 'abc'],
    ['tab\there', 'tab here'],
    ['plain', 'plain'],
  ])('reads %j as %j', (input, expected) => {
    expect(withoutUnsafeCharacters(input)).toBe(expected)
  })

  it('refuses text that is not JSON', () => {
    expect(parseExtensionDirectory('{')).toMatchObject({ ok: false, field: 'list' })
  })

  it('reads the snapshot the repository ships', () => {
    const text = fs.readFileSync(path.resolve(EXTENSIONS_DIRECTORY_SNAPSHOT_PATH), 'utf8')
    expect(parseExtensionDirectory(text)).toMatchObject({ ok: true })
  })
})

describe('extensionDirectoryCategory', () => {
  it.each([
    ['memory', 'memory'],
    [' Preview-And-Files ', 'preview-and-files'],
    ['games', 'other'],
    [undefined, 'other'],
  ])('lists %s as %s', (given, expected) => {
    expect(extensionDirectoryCategory(given)).toBe(expected)
  })
})

describe('extensionDirectoryInstallSource', () => {
  it('installs npm entries by package name and git entries by URL, both unpinned', () => {
    expect(extensionDirectoryInstallSource({ kind: 'npm', packageName: '@a/b' })).toBe('npm:@a/b')
    expect(extensionDirectoryInstallSource({ kind: 'git', url: 'https://github.com/a/b' })).toBe(
      'https://github.com/a/b',
    )
  })
})

describe('browseExtensionDirectory', () => {
  const entries = [
    entry({
      id: 'b-few',
      name: 'Beta',
      stars: 5,
      monthlyDownloads: null,
      updatedAt: '2026-12-10T00:00:00Z',
      publishedAt: '2026-11-01T00:00:00Z',
    }),
    entry({
      id: 'a-many',
      name: 'alpha',
      category: 'memory',
      stars: 50,
      monthlyDownloads: 10,
      updatedAt: '2026-12-01T00:00:00Z',
      publishedAt: '2026-02-01T00:00:00Z',
    }),
    entry({
      id: 'c-none',
      name: 'Gamma',
      category: 'other',
      stars: null,
      monthlyDownloads: 900,
      updatedAt: '2026-12-20T00:00:00Z',
      publishedAt: '2026-06-01T00:00:00Z',
    }),
  ]
  const ids = (
    filter: Parameters<typeof browseExtensionDirectory>[1]['filter'],
    sort: Parameters<typeof browseExtensionDirectory>[1]['sort'],
  ) => browseExtensionDirectory(entries, { filter, sort }).map((each) => each.id)

  it.each([
    ['popular', ['a-many', 'b-few', 'c-none']],
    ['downloads', ['c-none', 'a-many', 'b-few']],
    ['updated', ['c-none', 'b-few', 'a-many']],
    ['newest', ['b-few', 'c-none', 'a-many']],
    ['name', ['a-many', 'b-few', 'c-none']],
  ] as const)('orders by %s', (sort, expected) => {
    expect(ids('all', sort)).toEqual(expected)
  })

  it('keeps a chip with every sort', () => {
    expect(ids('memory', 'downloads')).toEqual(['a-many'])
    expect(ids('other', 'popular')).toEqual(['c-none'])
  })

  it('offers Other only when an entry has it', () => {
    expect(extensionDirectoryFilters(entries).at(-1)).toBe('other')
    expect(extensionDirectoryFilters(entries.slice(0, 2))).not.toContain('other')
  })
})

describe('formatExtensionDirectoryCount', () => {
  it.each([
    [950, '950'],
    [1_000, '1k'],
    [1_240, '1.2k'],
    [12_100, '12k'],
    [1_300_000, '1.3M'],
  ])('shows %d as %s', (value, expected) => {
    expect(formatExtensionDirectoryCount(value)).toBe(expected)
  })
})

describe('extensionDirectorySourceLabel', () => {
  it.each([
    [{ kind: 'npm', packageName: '@acme/x' }, 'npm'],
    [{ kind: 'git', url: 'https://github.com/acme/x' }, 'GitHub'],
    [{ kind: 'git', url: 'https://gitlab.com/acme/x' }, 'git'],
    [{ kind: 'git', url: 'not a url' }, 'git'],
  ] as const)('names %j %s', (source, label) => {
    expect(extensionDirectorySourceLabel(source)).toBe(label)
  })
})
