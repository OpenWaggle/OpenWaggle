import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type {
  ExtensionDirectory,
  ExtensionDirectoryEntry,
} from '../../../../src/shared/extensions-directory/contract'
import {
  builtExtensionListFile,
  extensionDirectoryDataBlock,
  extensionEntryView,
  extensionListPending,
  extensionRepositoryLabel,
  fetchExtensionDirectory,
  loadBuiltExtensionDirectory,
  loadExtensionDirectoryForBuild,
  readExtensionDirectoryDataBlock,
  readStoredExtensionsLayout,
  shellQuoted,
} from '../extensions-page'

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PREVIEW_FIXTURE = 'fixtures/extensions-directory/website-preview.json'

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

function list(entries: readonly ExtensionDirectoryEntry[]) {
  const value: ExtensionDirectory = {
    formatVersion: 1,
    generatedAt: '2026-12-21T00:00:00Z',
    entries,
  }
  return value
}

function respond(body: string, status = 200) {
  return () => Promise.resolve(new Response(body, { status }))
}

describe('the list the page is built from', () => {
  it.each([
    [undefined, path.join(REPOSITORY_ROOT, 'build/extensions-directory.json')],
    ['  ', path.join(REPOSITORY_ROOT, 'build/extensions-directory.json')],
    [PREVIEW_FIXTURE, path.join(REPOSITORY_ROOT, PREVIEW_FIXTURE)],
    ['/elsewhere/list.json', '/elsewhere/list.json'],
  ])('reads %j as %s', (override, expected) => {
    expect(builtExtensionListFile(REPOSITORY_ROOT, override, path)).toBe(expected)
  })

  it('builds from the shipped copy, which stays an empty list', async () => {
    const file = builtExtensionListFile(REPOSITORY_ROOT, undefined, path)
    const directory = await loadBuiltExtensionDirectory(file, { readFile })
    expect(directory.entries).toEqual([])
  })

  it('builds from the preview fixture, which has every label, source kind and Other', async () => {
    const file = builtExtensionListFile(REPOSITORY_ROOT, PREVIEW_FIXTURE, path)
    const { entries } = await loadBuiltExtensionDirectory(file, { readFile })
    expect(entries).toHaveLength(9)
    expect(new Set(entries.map((each) => each.label))).toEqual(
      new Set(['by-openwaggle', 'verified-publisher', null]),
    )
    expect(new Set(entries.map((each) => each.source.kind))).toEqual(new Set(['npm', 'git']))
    expect(entries.some((each) => each.category === 'other')).toBe(true)
  })

  it('fails the build on a list that is not valid, naming the file and field', async () => {
    const readBroken = () => Promise.resolve(JSON.stringify({ ...list([]), formatVersion: 2 }))
    await expect(
      loadBuiltExtensionDirectory('/list.json', { readFile: readBroken }),
    ).rejects.toThrow('The extension list /list.json is not valid: formatVersion must be 1')
  })
})

// Round-3 review: the Pages build read only the committed empty copy, so the built page listed
// nothing in production.
describe('loadExtensionDirectoryForBuild', () => {
  const PUBLISHED = list([entry({ id: 'kanban' })])

  async function load(fetchList: () => Promise<Response>, override?: string) {
    const lines: string[] = []
    const requests: string[] = []
    const built = await loadExtensionDirectoryForBuild({
      repositoryRoot: REPOSITORY_ROOT,
      override,
      paths: path,
      fs: { readFile },
      fetch: (input) => {
        requests.push(input)
        return fetchList()
      },
      log: (line) => lines.push(line),
    })
    return { built, lines, requests }
  }

  it('builds from the published list', async () => {
    const { built, requests } = await load(respond(JSON.stringify(PUBLISHED)))
    expect(built).toEqual({ directory: PUBLISHED, origin: 'published' })
    expect(requests).toEqual(['https://openwaggle.ai/api/v1/extensions'])
  })

  it('builds from the committed copy, with a warning, when the published list cannot be read', async () => {
    const { built, lines } = await load(respond('', 503))
    expect(built).toEqual({ directory: expect.objectContaining({ entries: [] }), origin: 'file' })
    expect(lines).toEqual([
      'https://openwaggle.ai/api/v1/extensions could not be read; /extensions/ is built from build/extensions-directory.json.',
    ])
  })

  it('builds a preview from its file without reading the published list', async () => {
    const { built, requests } = await load(respond(JSON.stringify(PUBLISHED)), PREVIEW_FIXTURE)
    expect(built.origin).toBe('file')
    expect(built.directory.entries).toHaveLength(9)
    expect(requests).toEqual([])
  })

  it.each([
    ['file', 0, true],
    ['file', 2, false],
    ['published', 0, false],
  ] as const)('waits for the browser on a %s list of %i entries: %s', (origin, count, pending) => {
    expect(extensionListPending(origin, count)).toBe(pending)
  })
})

describe('extensionEntryView', () => {
  it('shows an npm entry with its label, counts and install lines', () => {
    const view = extensionEntryView(
      entry({
        id: 'obsidian-vault',
        name: 'Obsidian vault',
        description: 'Notes in your vault.',
        author: 'OpenWaggle',
        category: 'memory',
        source: { kind: 'npm', packageName: '@openwaggle/obsidian-vault' },
        repository: 'https://github.com/OpenWaggle/OpenWaggle',
        stars: 412,
        monthlyDownloads: 8310,
        label: 'by-openwaggle',
      }),
    )
    expect(view).toEqual({
      id: 'obsidian-vault',
      name: 'Obsidian vault',
      initial: 'O',
      description: 'Notes in your vault.',
      author: 'OpenWaggle',
      category: 'Memory',
      version: 'v1.0.0',
      source: 'npm',
      stars: '412',
      downloads: '8.3k/mo',
      popularity: '412 stars, 8310 downloads in the last 30 days',
      repository: 'https://github.com/OpenWaggle/OpenWaggle',
      repositoryLabel: 'OpenWaggle/OpenWaggle',
      label: 'By OpenWaggle',
      labelKind: 'by-openwaggle',
      labelDescription: 'Published by OpenWaggle from its own repository.',
      installSource: 'npm:@openwaggle/obsidian-vault',
      installCommand: 'openwaggle extensions install npm:@openwaggle/obsidian-vault',
      reportUrl:
        'https://github.com/OpenWaggle/OpenWaggle/issues/new?template=extension-report.yml' +
        '&title=%5BExtension%20report%5D%20Obsidian%20vault&extension-id=obsidian-vault' +
        '&repository=https%3A%2F%2Fgithub.com%2FOpenWaggle%2FOpenWaggle&version=1.0.0',
      reportLabel: 'Report Obsidian vault',
    })
  })

  it.each([
    ['https://github.com/acme/kanban.git', 'GitHub'],
    ['https://gitlab.com/fern/local-models.git', 'git'],
    ['ssh://git@github.com/acme/kanban.git', 'GitHub'],
  ])('shows a git entry from %s as %s, with no downloads and no label', (url, source) => {
    const view = extensionEntryView(
      entry({ id: 'kanban', source: { kind: 'git', url }, stars: null, monthlyDownloads: null }),
    )
    expect(view).toMatchObject({
      source,
      stars: null,
      downloads: null,
      popularity: '',
      label: null,
      labelDescription: null,
      installSource: url,
      installCommand: `openwaggle extensions install ${url}`,
    })
  })
})

// Round-3 review: the printed install command was not quoted. Round 4: quotes only when needed.
describe('shellQuoted', () => {
  it.each([
    ['npm:@scope/name', 'npm:@scope/name'],
    ['https://git.example.com:8443/a_b/c-d.git', 'https://git.example.com:8443/a_b/c-d.git'],
    ['git:github.com/acme/a@v1,x=%20+~', 'git:github.com/acme/a@v1,x=%20+~'],
    ["https://h/a';rm -rf ~", "'https://h/a'\\'';rm -rf ~'"],
    ['https://h/a$(id)', "'https://h/a$(id)'"],
    ['https://h/a#ref', "'https://h/a#ref'"],
    ['https://h/a b', "'https://h/a b'"],
    ['', "''"],
  ])('quotes %s as %s', (value, quoted) => {
    expect(shellQuoted(value)).toBe(quoted)
  })
})

describe('extensionRepositoryLabel', () => {
  it.each([
    ['https://github.com/acme/kanban', 'acme/kanban'],
    ['https://github.com/acme/kanban.git/', 'acme/kanban'],
    ['https://gitlab.com/fern/models', 'gitlab.com/fern/models'],
    ['https://example.com/', 'example.com'],
    ['not a url', 'not a url'],
  ])('%s reads %s', (repository, label) => {
    expect(extensionRepositoryLabel(repository)).toBe(label)
  })
})

describe('the data block', () => {
  it('escapes < so an entry cannot close the script tag, and reads back the same list', () => {
    const directory = list([entry({ id: 'a', description: '</script><b>' })])
    const block = extensionDirectoryDataBlock(directory)
    expect(block).not.toContain('<')
    expect(readExtensionDirectoryDataBlock(block)).toEqual(directory)
  })

  it.each([null, undefined, '', '{"formatVersion":2}'])('reads %j as no list', (text) => {
    expect(readExtensionDirectoryDataBlock(text)).toBeNull()
  })
})

describe('fetchExtensionDirectory', () => {
  const valid = list([entry({ id: 'a' })])

  it('returns a valid same-origin list', async () => {
    const requests: string[] = []
    const result = await fetchExtensionDirectory((input) => {
      requests.push(input)
      return Promise.resolve(new Response(JSON.stringify(valid)))
    })
    expect(requests).toEqual(['/api/v1/extensions'])
    expect(result).toEqual(valid)
  })

  it.each([
    ['a failed status', respond(JSON.stringify(valid), 503)],
    ['text that is not JSON', respond('<html>')],
    ['a list that fails the check', respond(JSON.stringify({ ...valid, entries: [{ id: 'a' }] }))],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('keeps the built list on %s', async (_name, fetchList) => {
    expect(await fetchExtensionDirectory(fetchList)).toBeNull()
  })

  it('gives up when the list does not arrive in time', async () => {
    const hanging = (_input: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    expect(await fetchExtensionDirectory(hanging, { timeoutMs: 5 })).toBeNull()
  })
})

describe('readStoredExtensionsLayout', () => {
  function storage(value: string | null) {
    return { getItem: () => value, setItem: () => undefined }
  }

  it.each([
    ['grid', 'grid'],
    ['list', 'list'],
    ['tiles', 'list'],
    [null, 'list'],
  ])('reads %j as %s', (stored, layout) => {
    expect(readStoredExtensionsLayout(storage(stored))).toBe(layout)
  })

  it('starts in the list layout when storage is blocked', () => {
    const blocked = {
      getItem: (key: string) => {
        throw new Error(`blocked: ${key}`)
      },
      setItem: () => undefined,
    }
    expect(readStoredExtensionsLayout(blocked)).toBe('list')
    expect(readStoredExtensionsLayout(undefined)).toBe('list')
  })
})
