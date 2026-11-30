import { describe, expect, it } from 'vitest'
import {
  loadLucideIcons,
  loadLucideRuntimeAsset,
  lucideIconCatalog,
  readLucideRuntime,
} from '../lucide-runtime'

describe('Lucide runtime', () => {
  it('reads the minified UMD build from the package, with a stable digest', async () => {
    const source = await readLucideRuntime()
    expect(source).toContain('@license lucide v')
    expect(source).toContain('globalThis')
    const asset = await loadLucideRuntimeAsset()
    expect(asset.source).toBe(source)
    expect(asset.digest).toMatch(/^[a-f0-9]{16}$/u)
  })

  it('loads the icon catalog from the same build', async () => {
    const icons = await loadLucideIcons()
    expect(icons.GitPullRequest).toEqual(
      expect.arrayContaining([['circle', { cx: '18', cy: '18', r: '3' }]]),
    )
    expect(Object.keys(icons).length).toBeGreaterThan(1000)
  })

  it('refuses a module without a well-formed catalog', () => {
    expect(() => lucideIconCatalog({})).toThrow('has no icons catalog')
    expect(() => lucideIconCatalog({ icons: { Broken: [['path']] } })).toThrow(
      'has a malformed Broken icon',
    )
    expect(() => lucideIconCatalog({ icons: { Broken: [['path', { d: {} }]] } })).toThrow(
      'has a malformed Broken icon',
    )
    expect(lucideIconCatalog({ icons: { Dot: [['circle', { r: 1 }]] } })).toEqual({
      Dot: [['circle', { r: 1 }]],
    })
  })
})
