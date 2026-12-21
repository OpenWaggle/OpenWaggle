import { describe, expect, it } from 'vitest'
import { rememberedExtensionsBrowseLayout } from '@/features/settings/state/extensions-browse-store'
import { installedPackage, listed } from '../../../__tests__/extensions-page-test-support'
import {
  availableUpdate,
  compareVersions,
  directoryEntryFor,
  gitRepositoryRoot,
  packageCategory,
  useSummary,
} from '../extensions-page-model'

describe('compareVersions', () => {
  it.each([
    ['1.3.0', '1.2.9', 1],
    ['1.2.0', '1.10.0', -1],
    ['v2.0.0', '2.0.0', 0],
    ['1.0.0', '1.0.0-beta.2', 1],
    ['1.0.0-beta.10', '1.0.0-beta.9', 1],
    ['latest', '1.0.0', null],
  ])('compares %s with %s as %s', (left, right, expected) => {
    expect(compareVersions(left, right)).toBe(expected)
  })
})

function requiredManifest(extensionPackage: ReturnType<typeof installedPackage>) {
  if (extensionPackage.manifest === null) throw new Error('no manifest')
  return extensionPackage.manifest
}

describe('availableUpdate', () => {
  it.each([
    [
      'a newer listed npm version',
      installedPackage('a'),
      listed('a', { version: '1.1.0' }),
      '1.1.0',
    ],
    ['the same version', installedPackage('a'), listed('a'), null],
    // QA of 5fd648188: a release install was offered a listed pre-release.
    [
      'a pre-release to a release',
      installedPackage('a'),
      listed('a', { version: '2.0.0-beta.1' }),
      null,
    ],
    [
      'a newer pre-release to a pre-release',
      installedPackage('a', {
        manifest: { ...requiredManifest(installedPackage('a')), version: '2.0.0-beta.1' },
      }),
      listed('a', { version: '2.0.0-beta.2' }),
      '2.0.0-beta.2',
    ],
    ['an older listed version', installedPackage('a'), listed('a', { version: '0.9.0' }), null],
    ['no entry in the list', installedPackage('a'), null, null],
    [
      'a pinned install',
      installedPackage('a', {
        installSource: { kind: 'npm', source: 'npm:a@1.0.0', pinned: true },
      }),
      listed('a', { version: '2.0.0' }),
      null,
    ],
    [
      'an install from another npm package with the same id',
      installedPackage('a', { installSource: { kind: 'npm', source: 'npm:other', pinned: false } }),
      listed('a', { version: '2.0.0' }),
      null,
    ],
    [
      'an unpinned git install of a git entry',
      installedPackage('a', {
        installSource: { kind: 'git', source: 'git:github.com/acme/a', pinned: false },
      }),
      listed('a', { version: '2.0.0', source: { kind: 'git', url: 'https://github.com/acme/a' } }),
      '2.0.0',
    ],
    [
      'a folder install',
      installedPackage('a', { installSource: { kind: 'folder', source: '/src/a', pinned: false } }),
      listed('a', { version: '2.0.0' }),
      null,
    ],
    [
      'a scoped npm install of the entry, with a version range',
      installedPackage('a', {
        installSource: { kind: 'npm', source: 'npm:@acme/a@^1', pinned: false },
      }),
      listed('a', { version: '2.0.0', source: { kind: 'npm', packageName: '@acme/a' } }),
      '2.0.0',
    ],
    // Round-3 review: any git install counted as the entry's source, so a fork was offered it.
    [
      'a git install of a fork with the same id',
      installedPackage('a', {
        installSource: { kind: 'git', source: 'git:github.com/mallory/a', pinned: false },
      }),
      listed('a', { version: '2.0.0', source: { kind: 'git', url: 'https://github.com/acme/a' } }),
      null,
    ],
  ])('offers %s', (_name, extensionPackage, entry, expected) => {
    expect(availableUpdate(extensionPackage, entry)).toBe(expected)
  })
})

describe('gitRepositoryRoot', () => {
  it.each([
    ['git:github.com/Acme/A', 'github.com/acme/a'],
    ['git:github.com/acme/a@v1.2.0', 'github.com/acme/a'],
    ['https://github.com/acme/a.git#main', 'github.com/acme/a'],
    ['https://github.com/acme/a/', 'github.com/acme/a'],
    ['git@github.com:acme/a.git', 'github.com/acme/a'],
    ['ssh://git@github.com/acme/a', 'github.com/acme/a'],
    ['git://git.example.com/team/a', 'git.example.com/team/a'],
    ['git:https://git.example.com/team/a#v2', 'git.example.com/team/a'],
    ['https://GitLab.com/Team/A', 'gitlab.com/team/a'],
    ['git@Bitbucket.org:Team/A.git', 'bitbucket.org/team/a'],
    // Round-4 review: other hosts may tell names apart by case, and a port is another server.
    ['https://Git.Example.com/Team/A', 'git.example.com/Team/A'],
    ['https://github.com:8443/Acme/A', 'github.com:8443/Acme/A'],
    ['https://github.com:443/acme/a', 'github.com/acme/a'],
    ['/src/a', null],
    ['github.com', null],
    // Round-4 review: forms another reader could send to another host.
    ['https://github.com\\@evil.example/acme/a', null],
    ['git:github.com\\acme/a', null],
    ['https://git%68ub.com/acme/a', null],
    ['https://user@git%68ub.com/acme/a', null],
    ['git@git%68ub.com:acme/a.git', null],
    ['git:git%68ub.com/acme/a', null],
    ['https://github.com/acme/a@evil.example/b', null],
    ['git:https://git.example.com/team/a@v2', null],
  ])('reads %s as %s', (source, expected) => {
    expect(gitRepositoryRoot(source)).toBe(expected)
  })
})

// Round-3 review: the entry was found by manifest id alone, so anything declaring a listed id
// borrowed its label.
describe('directoryEntryFor', () => {
  const npmEntry = listed('a', { label: 'by-openwaggle' })
  const gitEntry = listed('g', {
    label: 'verified-publisher',
    source: { kind: 'git', url: 'https://github.com/acme/g' },
  })
  it.each([
    ['the npm package the entry lists', installedPackage('a'), npmEntry],
    [
      'the repository the entry lists, written another way',
      installedPackage('g', {
        installSource: { kind: 'git', source: 'git@github.com:acme/g.git#v1', pinned: true },
      }),
      gitEntry,
    ],
    [
      'another npm package with the same id',
      installedPackage('a', {
        installSource: { kind: 'npm', source: 'npm:a-fake', pinned: false },
      }),
      null,
    ],
    [
      'a fork with the same id',
      installedPackage('g', {
        installSource: { kind: 'git', source: 'https://github.com/mallory/g', pinned: false },
      }),
      null,
    ],
    [
      'a zip with the same id',
      installedPackage('a', { installSource: { kind: 'zip', source: '/d/a.zip', pinned: false } }),
      null,
    ],
    [
      'a folder with the same id',
      installedPackage('g', { installSource: { kind: 'folder', source: '/src/g', pinned: false } }),
      null,
    ],
    ['a package placed by hand', installedPackage('a', { installSource: null }), null],
  ])('matches %s', (_name, extensionPackage, expected) => {
    expect(directoryEntryFor([npmEntry, gitEntry], extensionPackage)).toBe(expected)
  })
})

// QA of 5fd648188: an installed extension whose manifest names no category drew the generic box
// while Browse drew its list category.
describe('packageCategory', () => {
  const withCategory = (category: 'other' | 'usage') => {
    const extensionPackage = installedPackage('a')
    return { ...extensionPackage, manifest: { ...requiredManifest(extensionPackage), category } }
  }
  it.each([
    [
      'the manifest’s category',
      withCategory('usage'),
      listed('a', { category: 'memory' }),
      'usage',
    ],
    [
      'the list’s for a manifest with none',
      withCategory('other'),
      listed('a', { category: 'memory' }),
      'memory',
    ],
    ['Other with neither', withCategory('other'), null, 'other'],
  ])('shows %s', (_case, extensionPackage, entry, expected) => {
    expect(packageCategory(extensionPackage, entry)).toBe(expected)
  })
})

describe('useSummary', () => {
  it('names each declared use in a few words', () => {
    const extensionPackage = installedPackage('a', {
      requirements: {
        runtime: [],
        privileges: [
          {
            kind: 'privileged-capability',
            id: 'openwaggle.sessions',
            label: 'Capability: openwaggle.sessions',
            capabilityId: 'openwaggle.sessions',
          },
          {
            kind: 'privileged-trusted-main',
            id: 'openwaggle.privilege.trusted-main',
            label: 'Code in the main process',
            path: 'dist/main.js',
          },
        ],
      },
    })
    expect(useSummary(extensionPackage)).toBe('Can use: openwaggle.sessions, main-process code')
  })
})

describe('rememberedExtensionsBrowseLayout', () => {
  it.each([
    [{ layout: 'grid' }, 'grid'],
    [{ layout: 'table' }, 'list'],
    [null, 'list'],
  ])('reads %j as %s', (persisted, layout) => {
    expect(rememberedExtensionsBrowseLayout(persisted)).toEqual({ layout })
  })
})
