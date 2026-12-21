import { describe, expect, it } from 'vitest'
import { browsableRepositoryUrl, packageJsonRepositoryUrl } from '../repository-url'

describe('browsableRepositoryUrl', () => {
  it.each([
    ['https://github.com/acme/notes', 'https://github.com/acme/notes'],
    ['https://github.com/acme/notes.git', 'https://github.com/acme/notes'],
    ['https://github.com/acme/notes/', 'https://github.com/acme/notes'],
    ['git+https://github.com/acme/notes.git', 'https://github.com/acme/notes'],
    ['git+ssh://git@github.com/acme/notes.git', 'https://github.com/acme/notes'],
    ['git://github.com/acme/notes.git', 'https://github.com/acme/notes'],
    ['ssh://git@git.example.test:2222/acme/notes.git', 'https://git.example.test/acme/notes'],
    ['git@github.com:acme/notes.git', 'https://github.com/acme/notes'],
    ['git@gitlab.com:group/sub/notes.git', 'https://gitlab.com/group/sub/notes'],
    ['github:acme/notes', 'https://github.com/acme/notes'],
    ['gitlab:acme/notes', 'https://gitlab.com/acme/notes'],
    ['bitbucket:acme/notes', 'https://bitbucket.org/acme/notes'],
    ['gist:11081aaa281', 'https://gist.github.com/11081aaa281'],
    ['acme/notes', 'https://github.com/acme/notes'],
    ['git:github.com/acme/notes', 'https://github.com/acme/notes'],
    ['github.com/acme/notes', 'https://github.com/acme/notes'],
    [
      'https://user:token@git.example.test:8443/acme/notes.git',
      'https://git.example.test:8443/acme/notes',
    ],
    ['http://git.internal.test/acme/notes', 'http://git.internal.test/acme/notes'],
    ['https://github.com/acme/notes#readme', 'https://github.com/acme/notes'],
    ['  https://github.com/acme/notes  ', 'https://github.com/acme/notes'],
  ])('reads %s as %s', (raw, expected) => {
    expect(browsableRepositoryUrl(raw)).toBe(expected)
  })

  it.each([
    [''],
    ['   '],
    ['file:///Users/me/notes'],
    ['javascript:alert(1)'],
    ['unknown:acme/notes'],
    ['notes'],
    ['https://github.com/'],
  ])('names no web repository for %j', (raw) => {
    expect(browsableRepositoryUrl(raw)).toBeNull()
  })
})

describe('packageJsonRepositoryUrl', () => {
  it('reads the string form and the url of the object form', () => {
    expect(packageJsonRepositoryUrl({ repository: 'github:acme/notes' })).toBe(
      'https://github.com/acme/notes',
    )
    expect(
      packageJsonRepositoryUrl({
        repository: { type: 'git', url: 'git+https://github.com/acme/notes.git', directory: 'x' },
      }),
    ).toBe('https://github.com/acme/notes')
  })

  it('is null without a usable repository', () => {
    expect(packageJsonRepositoryUrl(null)).toBeNull()
    expect(packageJsonRepositoryUrl('text')).toBeNull()
    expect(packageJsonRepositoryUrl({})).toBeNull()
    expect(packageJsonRepositoryUrl({ repository: 42 })).toBeNull()
    expect(packageJsonRepositoryUrl({ repository: { type: 'git' } })).toBeNull()
  })
})
