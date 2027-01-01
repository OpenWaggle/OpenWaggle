import { describe, expect, it } from 'vitest'
import { iconReferenceFiles, normalizeRelativePath, orderManifestIcons } from '../icon-references'
import { FRAMEWORK_ICON_FILES } from '../project-icon-locations'

describe('normalizeRelativePath', () => {
  it.each([
    ['a/./b/../c', 'a/c'],
    ['./x.svg', 'x.svg'],
    ['../outside.svg', null],
    ['a/../../outside.svg', null],
  ])('normalizes %s', (value, expected) => {
    expect(normalizeRelativePath(value)).toBe(expected)
  })
})

describe('iconReferenceFiles', () => {
  it.each([
    ['/favicon.svg', '', ['public/favicon.svg', 'favicon.svg']],
    ['favicon.svg?v=2', '', ['favicon.svg', 'public/favicon.svg']],
    ['./img/logo.png', 'public', ['public/img/logo.png']],
    ['/img/logo.png', 'public', ['public/img/logo.png', 'img/logo.png']],
    ['https://example.com/icon.png', '', []],
    ['//cdn.example.com/icon.png', '', []],
    ['../../../etc/passwd', '', []],
    ['', '', []],
  ])('maps %s in %j to project files', (reference, container, expected) => {
    expect(iconReferenceFiles(reference, container)).toEqual(expected)
  })
})

describe('orderManifestIcons', () => {
  it('prefers the smallest icon of 64 px or more, then larger gaps, then smaller icons', () => {
    expect(
      orderManifestIcons([
        { src: 'tiny.png', sizes: '16x16' },
        { src: 'huge.png', sizes: '512x512' },
        { src: 'unsized.png' },
        { src: 'medium.png', sizes: '96x96' },
        { src: 'small.png', sizes: '32x32' },
      ]),
    ).toEqual(['medium.png', 'huge.png', 'small.png', 'tiny.png', 'unsized.png'])
  })
})

describe('framework icon locations', () => {
  it('lists favicons first, then Next.js, Electron and .github logos', () => {
    expect(FRAMEWORK_ICON_FILES.slice(0, 3)).toEqual(['favicon.svg', 'favicon.png', 'favicon.ico'])
    expect(FRAMEWORK_ICON_FILES).toContain('src/app/apple-icon.png')
    expect(FRAMEWORK_ICON_FILES.indexOf('app/icon.svg')).toBeGreaterThan(
      FRAMEWORK_ICON_FILES.indexOf('assets/favicon.ico'),
    )
    expect(FRAMEWORK_ICON_FILES.indexOf('build/icon.png')).toBeLessThan(
      FRAMEWORK_ICON_FILES.indexOf('.github/logo.svg'),
    )
    expect(FRAMEWORK_ICON_FILES).toContain('resources/icon.png')
  })
})
