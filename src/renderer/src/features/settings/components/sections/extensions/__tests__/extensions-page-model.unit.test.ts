import { describe, expect, it } from 'vitest'
import { rememberedExtensionsBrowseLayout } from '@/features/settings/state/extensions-browse-store'
import { installedPackage, listed } from '../../../__tests__/extensions-page-test-support'
import { availableUpdate, compareVersions, useSummary } from '../extensions-page-model'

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

describe('availableUpdate', () => {
  it.each([
    [
      'a newer listed npm version',
      installedPackage('a'),
      listed('a', { version: '1.1.0' }),
      '1.1.0',
    ],
    ['the same version', installedPackage('a'), listed('a'), null],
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
  ])('offers %s', (_name, extensionPackage, entry, expected) => {
    expect(availableUpdate(extensionPackage, entry)).toBe(expected)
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
