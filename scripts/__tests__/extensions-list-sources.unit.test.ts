import { gunzipSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { parseBlockList } from '../extensions-list/block-list'
import { packageRepository } from '../extensions-list/repository'
import { readPackageFile } from '../extensions-list/tarball'
import { tarball } from './extensions-list-fixtures'

describe('packageRepository', () => {
  it.each([
    ['owner/name', 'https://github.com/owner/name'],
    ['github:owner/name', 'https://github.com/owner/name'],
    ['gitlab:group/sub/name', 'https://gitlab.com/group/sub/name'],
    ['bitbucket:team/name', 'https://bitbucket.org/team/name'],
    ['git+https://github.com/Owner/Name.git', 'https://github.com/Owner/Name'],
    ['git://github.com/owner/name.git', 'https://github.com/owner/name'],
    ['git+ssh://git@github.com/owner/name.git', 'https://github.com/owner/name'],
    ['git@github.com:owner/name.git', 'https://github.com/owner/name'],
    ['https://www.github.com/owner/name/tree/main#readme', 'https://github.com/owner/name'],
    ['https://token:x@git.example.com/team/name.git?x=1', 'https://git.example.com/team/name'],
    ['git+https://github.com/owner/name@refs/heads/main', 'https://github.com/owner/name'],
  ])('reads %s as %s', (value, root) => {
    expect(packageRepository(value)?.root).toBe(root)
  })

  it.each([
    ['a single name', 'name'],
    ['a gist', 'gist:11081aaa281'],
    ['a file URL', 'file:///tmp/name'],
    ['a path that climbs', 'https://github.com/owner/../name'],
    ['no address at all', { type: 'git' }],
    ['a number', 7],
  ])('names no repository for %s', (_case, value) => {
    expect(packageRepository(value)).toBeUndefined()
  })

  it('links a GitHub package folder, and ignores a folder that is not a plain path', () => {
    const url = 'https://github.com/o/mono'
    expect(packageRepository({ url, directory: 'packages/tool' })?.browsable).toBe(
      `${url}/tree/HEAD/packages/tool`,
    )
    expect(packageRepository({ url, directory: '../escape' })?.browsable).toBe(url)
  })
})

describe('readPackageFile', () => {
  const MANIFEST = 'openwaggle.extension.json'

  it('reads the file at the top of the package, whatever the folder is called', () => {
    const bytes = tarball({ 'pkg/README.md': 'hi', 'pkg/openwaggle.extension.json': '{"id":"x"}' })
    expect(readPackageFile(bytes, MANIFEST, 1024)).toBe('{"id":"x"}')
  })

  it('reads a path given by a pax record', () => {
    // Past the header's 100-character name field, so only the pax record holds the whole path.
    const bytes = tarball({ [`${'p'.repeat(90)}/${MANIFEST}`]: '{}' })
    expect(readPackageFile(bytes, MANIFEST, 1024)).toBe('{}')
  })

  it('finds nothing in a nested folder or a package without the file', () => {
    const bytes = tarball({ 'package/src/openwaggle.extension.json': '{}' })
    expect(readPackageFile(bytes, MANIFEST, 1024)).toBeUndefined()
  })

  it.each([
    ['not gzip', Buffer.from('plain text'), 'the tarball is not gzip'],
    [
      'truncated',
      gzipSync(gunzipSync(tarball({ 'package/a': 'x'.repeat(600) })).subarray(0, 700)),
      'the tarball is truncated',
    ],
    [
      'over the file limit',
      tarball({ 'package/openwaggle.extension.json': 'x'.repeat(2048) }),
      `${MANIFEST} is larger than 1024 bytes`,
    ],
  ])('refuses a tarball that is %s', (_case, bytes, message) => {
    expect(() => readPackageFile(bytes, MANIFEST, 1024)).toThrow(message)
  })
})

describe('parseBlockList', () => {
  it('reads entries by id, npm package and repository', () => {
    const blocked = [
      { id: 'a', reason: 'One.' },
      { npm: '@s/b', reason: 'Two.' },
      { repository: 'https://github.com/o/c', reason: 'Three.' },
    ]
    expect(parseBlockList(JSON.stringify({ blocked }))).toEqual(blocked)
  })

  it.each([
    ['not JSON', '{'],
    ['an entry without a reason', '{"blocked":[{"id":"a"}]}'],
    ['an entry with a blank reason', '{"blocked":[{"id":"a","reason":" "}]}'],
    ['an entry naming two things', '{"blocked":[{"id":"a","npm":"a","reason":"x"}]}'],
    ['a repository it cannot read', '{"blocked":[{"repository":"nowhere","reason":"x"}]}'],
  ])('refuses a list with %s', (_case, text) => {
    expect(() => parseBlockList(text)).toThrow('.github/extensions-blocklist.json')
  })
})
