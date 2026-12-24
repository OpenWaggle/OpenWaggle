import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  entryKindSync,
  pathExistsSync,
  readTextFileIfPresentSync,
  readTextFileSync,
  realPathSync,
  writeFileAtomicallySync,
} from '../synchronous-files'

const PERMISSIONS = 0o777

let folder: string

beforeEach(() => {
  folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'openwaggle-pi-sync-hooks-')))
})

afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

describe('synchronous files for Pi hooks', () => {
  it('reads a text file, and reads nothing where there is no file', () => {
    const file = path.join(folder, 'settings.json')
    writeFileSync(file, '{"theme":"dark"}\n')

    expect(readTextFileSync(file)).toBe('{"theme":"dark"}\n')
    expect(readTextFileIfPresentSync(file)).toBe('{"theme":"dark"}\n')
    expect(readTextFileIfPresentSync(path.join(folder, 'missing.json'))).toBeUndefined()
    expect(readTextFileIfPresentSync(path.join(file, 'below-a-file.json'))).toBeUndefined()
    expect(() => readTextFileSync(path.join(folder, 'missing.json'))).toThrow(/ENOENT/u)
  })

  it('still fails a read that is not about a missing file', () => {
    expect(() => readTextFileIfPresentSync(folder)).toThrow(/EISDIR/u)
  })

  it('tells whether a path resolves', () => {
    const link = path.join(folder, 'dangling')
    symlinkSync(path.join(folder, 'nowhere'), link)

    expect(pathExistsSync(folder)).toBe(true)
    expect(pathExistsSync(link)).toBe(false)
  })

  it('tells a link, even a dangling one, from nothing and from a file, without following it', () => {
    const file = path.join(folder, 'mcp.json')
    writeFileSync(file, '{}')
    const dangling = path.join(folder, 'dangling.json')
    symlinkSync(path.join(folder, 'missing.json'), dangling)

    expect(entryKindSync(file)).toBe('other')
    expect(entryKindSync(folder)).toBe('other')
    expect(entryKindSync(dangling)).toBe('symbolic-link')
    expect(entryKindSync(path.join(folder, 'missing.json'))).toBe('none')
    expect(entryKindSync(path.join(file, 'below-a-file'))).toBe('none')
  })

  it('resolves links, and gives each name in the case the file system stores', () => {
    mkdirSync(path.join(folder, 'Stored', 'Case'), { recursive: true })
    symlinkSync(path.join(folder, 'Stored'), path.join(folder, 'link'))

    expect(realPathSync(path.join(folder, 'link', 'Case'))).toBe(
      path.join(folder, 'Stored', 'Case'),
    )
    const typed = path.join(folder, 'stored', 'case')
    // On a case-insensitive volume the typed spelling is found, and answered as stored.
    if (pathExistsSync(typed)) expect(realPathSync(typed)).toBe(path.join(folder, 'Stored', 'Case'))
  })

  it('creates the folder and writes a new file, with the mode asked for', () => {
    const file = path.join(folder, 'new', 'mcp.json')

    writeFileAtomicallySync(file, '{}\n', { newFileMode: 0o600 })

    expect(readFileSync(file, 'utf8')).toBe('{}\n')
    expect(statSync(file).mode & PERMISSIONS).toBe(0o600)
    expect(readdirSync(path.dirname(file))).toEqual(['mcp.json'])
  })

  it('gives an existing file the mode asked for in place of its own', () => {
    const file = path.join(folder, 'settings.json')
    writeFileSync(file, 'old')
    chmodSync(file, 0o644)

    writeFileAtomicallySync(file, 'new', { mode: 0o600 })

    expect(readFileSync(file, 'utf8')).toBe('new')
    expect(statSync(file).mode & PERMISSIONS).toBe(0o600)
  })

  it('replaces a file whole and keeps its permission bits, past the umask', () => {
    const file = path.join(folder, 'settings.json')
    writeFileSync(file, 'old')
    chmodSync(file, 0o664)

    writeFileAtomicallySync(file, new TextEncoder().encode('new content'))

    expect(readFileSync(file, 'utf8')).toBe('new content')
    expect(statSync(file).mode & PERMISSIONS).toBe(0o664)
    expect(readdirSync(folder)).toEqual(['settings.json'])
  })

  it('refuses to replace a file it may not write, as writing it in place would', () => {
    const file = path.join(folder, 'settings.json')
    writeFileSync(file, 'read only')
    chmodSync(file, 0o444)

    expect(() => writeFileAtomicallySync(file, 'new')).toThrow(/EACCES/u)
    expect(readFileSync(file, 'utf8')).toBe('read only')
    expect(readdirSync(folder)).toEqual(['settings.json'])
  })

  it('writes through a link to the file it points to, and the link stays a link', () => {
    const dotfiles = path.join(folder, 'dotfiles')
    mkdirSync(dotfiles)
    const real = path.join(dotfiles, 'settings.json')
    writeFileSync(real, 'old')
    const link = path.join(folder, 'settings.json')
    symlinkSync(real, link)
    const dangling = path.join(folder, 'other.json')
    symlinkSync(path.join(dotfiles, 'later', 'other.json'), dangling)

    writeFileAtomicallySync(link, 'new')
    writeFileAtomicallySync(dangling, 'created')

    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(real, 'utf8')).toBe('new')
    expect(lstatSync(dangling).isSymbolicLink()).toBe(true)
    expect(readFileSync(path.join(dotfiles, 'later', 'other.json'), 'utf8')).toBe('created')
  })

  it('leaves the file and no temporary file behind when the write fails', () => {
    const target = path.join(folder, 'settings.json')
    mkdirSync(path.join(target, 'occupied'), { recursive: true })

    expect(() => writeFileAtomicallySync(target, 'content')).toThrow()
    expect(readdirSync(folder)).toEqual(['settings.json'])
    expect(statSync(target).isDirectory()).toBe(true)
  })
})
