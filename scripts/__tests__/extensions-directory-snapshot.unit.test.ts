import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { refreshExtensionsDirectorySnapshot } from '../extensions-directory-snapshot'
import { json, LIST_URL } from './extensions-list-test-support'

const SEED =
  '{\n  "formatVersion": 1,\n  "generatedAt": "2026-12-21T00:00:00Z",\n  "entries": []\n}\n'
const PUBLISHED = {
  formatVersion: 1,
  generatedAt: '2026-12-21T09:00:00.000Z',
  entries: [
    {
      id: 'kanban',
      name: 'Kanban',
      description: null,
      author: 'ann',
      category: 'workflow',
      version: '1.2.0',
      source: { kind: 'git', url: 'https://github.com/ann/kanban.git' },
      repository: 'https://github.com/ann/kanban',
      stars: 3,
      monthlyDownloads: null,
      updatedAt: '2026-12-19T08:00:00.000Z',
      publishedAt: '2026-03-02T12:00:00.000Z',
      label: null,
    },
  ],
}

let directory: string
let target: string

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'extensions-snapshot-'))
  target = path.join(directory, 'extensions-directory.json')
  fs.writeFileSync(target, SEED)
})

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true })
})

async function refresh(respond: () => Response | Promise<Response>) {
  const lines: string[] = []
  await refreshExtensionsDirectorySnapshot({
    fetch: async (url) => {
      expect(url).toBe(LIST_URL)
      return respond()
    },
    log: (line) => {
      lines.push(line)
    },
    target,
    url: LIST_URL,
  })
  return lines
}

describe('refreshExtensionsDirectorySnapshot', () => {
  it('writes the published list', async () => {
    const lines = await refresh(() => json(PUBLISHED))

    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual(PUBLISHED)
    expect(lines).toEqual([
      'Wrote 1 extensions, generated 2026-12-21T09:00:00.000Z, to extensions-directory.json.',
    ])
  })

  it.each([
    [
      'nothing is published',
      () => json({ error: 'no extension list is published' }, { status: 404 }),
    ],
    ['the endpoint fails', () => new Response('down', { status: 503 })],
    ['the network fails', () => Promise.reject(new TypeError('fetch failed'))],
    ['the answer is not JSON', () => new Response('<html>')],
    ['the list is invalid', () => json({ ...PUBLISHED, formatVersion: 2 })],
  ])('warns and keeps the shipped copy when %s', async (_case, respond) => {
    const lines = await refresh(respond)

    expect(fs.readFileSync(target, 'utf8')).toBe(SEED)
    expect(fs.readdirSync(directory)).toEqual(['extensions-directory.json'])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(
      /^::warning::The shipped extension list was not refreshed \(.+\); the release keeps the copy it has\.$/u,
    )
  })
})
