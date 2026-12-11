import { describe, expect, it } from 'vitest'
import { initialChunkFiles, preloadDependencies } from '../vite/initial-chunk-preloads'

const PAGE = '/repo/src/renderer/index.html'

const bundle = {
  'assets/index.js': {
    type: 'chunk',
    isEntry: true,
    facadeModuleId: PAGE,
    imports: ['assets/react.js', 'assets/shell.js'],
  },
  // An entry the build emits that the page does not load, like a Shiki grammar.
  'assets/shiki/langs/markdown.js': {
    type: 'chunk',
    isEntry: true,
    facadeModuleId: '/repo/node_modules/@shikijs/langs/dist/markdown.mjs',
    imports: ['assets/shiki/langs/css.js'],
  },
  'assets/shiki/langs/css.js': {
    type: 'chunk',
    isEntry: true,
    facadeModuleId: '/repo/node_modules/@shikijs/langs/dist/css.mjs',
  },
  'assets/react.js': { type: 'chunk', imports: [] },
  'assets/shell.js': { type: 'chunk', imports: ['assets/react.js', 'assets/icons.js'] },
  'assets/icons.js': { type: 'chunk' },
  'assets/Settings.js': { type: 'chunk', imports: ['assets/react.js', 'assets/settings-form.js'] },
  'assets/settings-form.js': { type: 'chunk', imports: ['assets/react.js'] },
  'assets/index.css': { type: 'asset' },
} as const

describe('initialChunkFiles', () => {
  it("is the page's entry and every chunk it reaches through static imports", () => {
    expect([...initialChunkFiles(bundle, PAGE)].sort()).toEqual([
      'assets/icons.js',
      'assets/index.js',
      'assets/react.js',
      'assets/shell.js',
    ])
  })

  // A grammar whose preload list lost its embedded grammars loaded them one import at a time.
  it('keeps a lazy entry the page does not load out of the initial chunks', () => {
    const initial = initialChunkFiles(bundle, PAGE)
    expect(
      preloadDependencies(
        ['assets/shiki/langs/markdown.js', 'assets/shiki/langs/css.js'],
        initial,
        'js',
      ),
    ).toEqual(['assets/shiki/langs/markdown.js', 'assets/shiki/langs/css.js'])
  })

  // On Windows the page comes from `path.resolve` with backslashes and Vite's ids have forward
  // slashes: every renderer build there threw, with no entry built from the page.
  it("finds a Windows page's entry, whose id has forward slashes", () => {
    const windows = {
      'assets/index.js': {
        type: 'chunk',
        isEntry: true,
        facadeModuleId: 'C:/repo/src/renderer/index.html',
        imports: ['assets/react.js'],
      },
      'assets/react.js': { type: 'chunk' },
    } as const
    expect([...initialChunkFiles(windows, 'C:\\repo\\src\\renderer\\index.html')].sort()).toEqual([
      'assets/index.js',
      'assets/react.js',
    ])
  })

  it('fails when no entry is built from the page', () => {
    expect(() => initialChunkFiles(bundle, '/repo/src/renderer/other.html')).toThrow(
      'No entry chunk is built from /repo/src/renderer/other.html',
    )
  })
})

describe('preloadDependencies', () => {
  const initial = initialChunkFiles(bundle, PAGE)
  const settingsDependencies = ['assets/Settings.js', 'assets/settings-form.js', 'assets/react.js']

  it('keeps what a lazy surface needs beyond the first load', () => {
    expect(preloadDependencies(settingsDependencies, initial, 'js')).toEqual([
      'assets/Settings.js',
      'assets/settings-form.js',
    ])
  })

  // index.html's own preload list is what loads the initial chunks; emptying it left the page to
  // discover them one static import at a time.
  it('leaves the page list whole', () => {
    expect(preloadDependencies(['assets/react.js', 'assets/shell.js'], initial, 'html')).toEqual([
      'assets/react.js',
      'assets/shell.js',
    ])
  })
})
