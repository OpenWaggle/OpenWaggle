import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ANTHROPIC_LAZY_MODULE } from '../vite/anthropic-bedrock-lazy-modules'
import { MAIN_LAZY_MODULES, mainBundleLoaderOf } from '../vite/main-lazy-modules'

describe('the Anthropic SDK the main bundle loads from a lazy module', () => {
  // Pi's Anthropic Messages API imports `@anthropic-ai/sdk`: resolved to the package, it puts the
  // SDK (246 KiB) back into what every process reads at startup.
  it('resolves @anthropic-ai/sdk to the stand-in that loads anthropic-module.js', () => {
    const loader = mainBundleLoaderOf('@anthropic-ai/sdk')

    expect(loader).toBe(path.resolve('src/main/adapters/pi/anthropic/anthropic-sdk.ts'))
    expect(existsSync(String(loader))).toBe(true)
    expect(MAIN_LAZY_MODULES).toContain(ANTHROPIC_LAZY_MODULE)
  })

  // An SDK upgrade that moves its ESM entry would otherwise build the wrong file, or none.
  it('builds anthropic-module.js from the file @anthropic-ai/sdk exports to an ESM import', () => {
    const root = path.dirname(ANTHROPIC_LAZY_MODULE.entry)
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

    expect(manifest).toMatchObject({
      name: '@anthropic-ai/sdk',
      exports: { '.': { default: `./${path.relative(root, ANTHROPIC_LAZY_MODULE.entry)}` } },
    })
  })
})
