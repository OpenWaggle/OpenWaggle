import { describe, expect, it } from 'vitest'
import {
  looksLikeNpmPackageName,
  parseExtensionInstallSource,
  sourceWithoutCredentials,
} from '../install-source'

function source(raw: string) {
  const parsed = parseExtensionInstallSource(raw)
  if (!parsed.ok) throw new Error(parsed.message)
  return parsed.source
}

function refusal(raw: string) {
  const parsed = parseExtensionInstallSource(raw)
  if (parsed.ok) throw new Error(`Expected ${raw} to be refused.`)
  return parsed.message
}

describe('extension install sources', () => {
  it('reads npm packages, pinned only at an exact version', () => {
    expect(source(' npm:@scope/name@1.2.0 ')).toEqual({
      kind: 'npm',
      source: 'npm:@scope/name@1.2.0',
      piSource: 'npm:@scope/name@1.2.0',
      packageName: '@scope/name',
      version: '1.2.0',
      pinned: true,
    })
    expect(source('npm:plain-name')).toMatchObject({
      packageName: 'plain-name',
      version: null,
      pinned: false,
    })
    expect(source('npm:@scope/name@^1.2.0')).toMatchObject({ version: '^1.2.0', pinned: false })
    expect(source('npm:name@next')).toMatchObject({ version: 'next', pinned: false })
    expect(source('npm:name@1.2.0-beta.1')).toMatchObject({ pinned: true })
    expect(refusal('npm:Not A Name')).toContain('is not an npm package name')
    expect(refusal('npm:name@')).toBe(
      'The npm source "npm:name@" ends with @ but names no version.',
    )
  })

  it("reads git shorthands and URLs, turning a trailing #ref into Pi's @ref", () => {
    expect(source('git:github.com/owner/repo@v1.0.0')).toEqual({
      kind: 'git',
      source: 'git:github.com/owner/repo@v1.0.0',
      piSource: 'git:github.com/owner/repo@v1.0.0',
      ref: 'v1.0.0',
      pinned: true,
      repositoryUrl: 'https://github.com/owner/repo',
    })
    expect(source('https://github.com/owner/repo.git#v2')).toEqual({
      kind: 'git',
      source: 'https://github.com/owner/repo.git#v2',
      piSource: 'git:https://github.com/owner/repo.git@v2',
      ref: 'v2',
      pinned: true,
      repositoryUrl: 'https://github.com/owner/repo',
    })
    expect(source('ssh://git@example.com/owner/repo')).toMatchObject({
      piSource: 'git:ssh://git@example.com/owner/repo',
      ref: null,
      pinned: false,
      repositoryUrl: 'https://example.com/owner/repo',
    })
    expect(source('git@github.com:owner/repo#main')).toMatchObject({
      piSource: 'git:git@github.com:owner/repo@main',
      ref: 'main',
      pinned: true,
      repositoryUrl: 'https://github.com/owner/repo',
    })
    expect(source('git:https://gitlab.com/group/project')).toMatchObject({
      piSource: 'git:https://gitlab.com/group/project',
      pinned: false,
      repositoryUrl: 'https://gitlab.com/group/project',
    })
    expect(source('git://example.com/owner/repo')).toEqual({
      kind: 'git',
      source: 'git://example.com/owner/repo',
      piSource: 'git:git://example.com/owner/repo',
      ref: null,
      pinned: false,
      repositoryUrl: 'https://example.com/owner/repo',
    })
    expect(source('git://example.com/owner/repo.git#v3')).toMatchObject({
      piSource: 'git:git://example.com/owner/repo.git@v3',
      ref: 'v3',
      pinned: true,
      repositoryUrl: 'https://example.com/owner/repo',
    })
    expect(source('git:git://example.com/owner/repo')).toMatchObject({
      piSource: 'git:git://example.com/owner/repo',
      repositoryUrl: 'https://example.com/owner/repo',
    })
    expect(refusal('git:github.com/only-owner')).toContain('is not a git repository')
    expect(refusal('https://example.com/')).toContain('is not a git repository')
    expect(refusal('git:github.com/owner/repo@v1#v2')).toBe(
      '"git:github.com/owner/repo@v1#v2" names a ref twice; keep either @v1 or #v2.',
    )
  })

  it('reads anything else as a zip file or a folder', () => {
    expect(source('./dist/extension.ZIP')).toEqual({ kind: 'zip', path: './dist/extension.ZIP' })
    expect(source('/home/me/extension')).toEqual({ kind: 'folder', path: '/home/me/extension' })
    expect(source('C:\\Users\\me\\extension.zip')).toEqual({
      kind: 'zip',
      path: 'C:\\Users\\me\\extension.zip',
    })
    expect(refusal('ftp://example.com/extension.zip')).toBe(
      '"ftp://example.com/extension.zip" uses an address OpenWaggle cannot install from.',
    )
    expect(refusal('   ')).toBe('Name an extension source to install.')
  })

  it('tells a package name from a folder path', () => {
    expect(looksLikeNpmPackageName('@scope/name')).toBe(true)
    expect(looksLikeNpmPackageName('name')).toBe(true)
    expect(looksLikeNpmPackageName('./name')).toBe(false)
    expect(looksLikeNpmPackageName('/abs/name')).toBe(false)
  })
})

describe('sourceWithoutCredentials', () => {
  it.each([
    ['https://user:token@github.com/acme/tool.git#v1', 'https://github.com/acme/tool.git#v1'],
    ['https://ghp_token@github.com/acme/tool', 'https://github.com/acme/tool'],
    ['git:https://user:p@ss@gitlab.com/acme/tool@v1', 'git:https://gitlab.com/acme/tool@v1'],
    ['git+https://user:token@github.com/acme/tool', 'git+https://github.com/acme/tool'],
    ['ssh://git:secret@github.com/acme/tool', 'ssh://git@github.com/acme/tool'],
    ['git+ssh://git@github.com/acme/tool', 'git+ssh://git@github.com/acme/tool'],
  ])('keeps no credential of %s', (source, expected) => {
    expect(sourceWithoutCredentials(source)).toBe(expected)
  })

  it.each([
    'git:github.com/acme/tool@v1.2.0',
    'git@github.com:acme/tool.git',
    'https://github.com/acme/tool#main',
    'npm:@scope/tool@1.0.0',
    '/Users/me/tools/tool.zip',
  ])('leaves %s as it is', (source) => {
    expect(sourceWithoutCredentials(source)).toBe(source)
  })
})
