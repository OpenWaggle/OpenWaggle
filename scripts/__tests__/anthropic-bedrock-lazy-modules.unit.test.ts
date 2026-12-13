import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AWS_SDK_IMPORTS } from '../../src/main/adapters/pi/aws-sdk/aws-sdk-module-file'
import { packageImports } from '../provider-sdk-imports'
import {
  ANTHROPIC_LAZY_MODULE,
  AWS_SDK_LAZY_MODULE,
  PI_AI_DEPENDENCY_ALIAS,
  piAiDependencySpecifier,
} from '../vite/anthropic-bedrock-lazy-modules'
import { MAIN_LAZY_MODULES, mainBundleLoaderOf } from '../vite/main-lazy-modules'
import { piAiDependencyDirectory } from '../vite/provider-sdk-lazy-modules'

const AWS_SDK_PACKAGES = Object.keys(AWS_SDK_IMPORTS)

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

describe('the AWS SDK the main bundle loads from a lazy module', () => {
  // Pi's Bedrock module imports them: resolved to the packages, they put the AWS SDK (348 KiB)
  // back into what every process reads at startup.
  it.each(AWS_SDK_PACKAGES)('resolves %s to the stand-in that loads aws-sdk-module.js', (name) => {
    const loader = mainBundleLoaderOf(name)

    expect(loader).toBe(path.resolve('src/main/adapters/pi/aws-sdk/aws-sdk.ts'))
    expect(existsSync(String(loader))).toBe(true)
    expect(MAIN_LAZY_MODULES).toContain(AWS_SDK_LAZY_MODULE)
  })

  // The stand-in reads exactly these names from the emitted file, which only the entry exports.
  it.each(AWS_SDK_PACKAGES)(
    'builds aws-sdk-module.js to export what Pi imports from %s',
    (name) => {
      const source = readFileSync(AWS_SDK_LAZY_MODULE.entry, 'utf8')
      const imports = packageImports([{ file: 'entry.ts', source }], piAiDependencySpecifier(name))

      expect(imports).toEqual({
        names: Object.keys(Reflect.get(AWS_SDK_IMPORTS, name)).toSorted(),
        unlisted: [],
      })
    },
  )

  // The app's source cannot name Pi's dependencies: the main build's aliases, which the lazy
  // modules' builds inherit, resolve each to the package Pi's own import resolves to.
  it.each(AWS_SDK_PACKAGES)('builds it from the %s Pi imports', (name) => {
    expect(Reflect.get(PI_AI_DEPENDENCY_ALIAS, piAiDependencySpecifier(name))).toBe(
      piAiDependencyDirectory(name),
    )
  })
})
