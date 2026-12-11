import { describe, expect, it } from 'vitest'
import { initialChunkFiles, preloadDependencies } from '../vite/initial-chunk-preloads'

const bundle = {
  'assets/index.js': {
    type: 'chunk',
    isEntry: true,
    imports: ['assets/react.js', 'assets/shell.js'],
  },
  'assets/react.js': { type: 'chunk', imports: [] },
  'assets/shell.js': { type: 'chunk', imports: ['assets/react.js', 'assets/icons.js'] },
  'assets/icons.js': { type: 'chunk' },
  'assets/Settings.js': { type: 'chunk', imports: ['assets/react.js', 'assets/settings-form.js'] },
  'assets/settings-form.js': { type: 'chunk', imports: ['assets/react.js'] },
  'assets/index.css': { type: 'asset' },
} as const

describe('initialChunkFiles', () => {
  it('is the entry and every chunk it reaches through static imports', () => {
    expect([...initialChunkFiles(bundle)].sort()).toEqual([
      'assets/icons.js',
      'assets/index.js',
      'assets/react.js',
      'assets/shell.js',
    ])
  })
})

describe('preloadDependencies', () => {
  const initial = initialChunkFiles(bundle)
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
