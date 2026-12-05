import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GOOGLE_GENAI_SDK_IMPORTS } from '../../src/main/adapters/pi/google-genai/google-genai-module-file'
import { OPENAI_SDK_IMPORTS } from '../../src/main/adapters/pi/openai/openai-module-file'
import { ANTHROPIC_SDK_IMPORTS } from '../../src/main/adapters/pi/anthropic/anthropic-module-file'
import { lockedDependents, packageImports } from '../provider-sdk-imports'

/** Every module pi-ai ships, the only installed package that depends on a provider SDK. */
function piAiModules() {
  const dist = path.join(realpathSync('node_modules/@earendil-works/pi-ai'), 'dist')
  return readdirSync(dist, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.js'))
    .map((file) => ({ file, source: readFileSync(path.join(dist, file), 'utf8') }))
}

describe('what built modules import from a package', () => {
  it.each([
    ['a default import', 'import OpenAI from "openai";', ['default'], []],
    [
      'named imports',
      'import { AzureOpenAI, OpenAI as Client } from "openai";',
      ['AzureOpenAI', 'OpenAI'],
      [],
    ],
    ['a re-export', 'export { FinishReason } from "openai";', ['FinishReason'], []],
    ['another package', 'import OpenAI from "openai-compatible"; import "./openai.js";', [], []],
    ['a namespace import', 'import * as sdk from "openai";', [], ['api.js: import * from openai']],
    ['a re-export of all', 'export * from "openai";', [], ['api.js: export * from openai']],
    ['a dynamic import', 'const sdk = import("openai");', [], ['api.js: import() of openai']],
    [
      'a subpath',
      'import { toFile } from "openai/uploads";',
      [],
      ['api.js: import of openai/uploads'],
    ],
  ])('lists %s', (_kind, source, names, unlisted) => {
    expect(packageImports([{ file: 'api.js', source }], 'openai')).toEqual({ names, unlisted })
  })
})

describe('the packages a lockfile says depend on a package', () => {
  const lockfile = JSON.stringify({
    workspaces: {
      '': { name: 'app', dependencies: { effect: '1.0.0' }, devDependencies: { openai: '1.0.0' } },
      'packages/sdk': { name: '@scope/sdk', peerDependencies: { zod: '4.0.0' } },
    },
    packages: {
      effect: ['effect@1.0.0', '', {}, 'sha512-a'],
      '@scope/ai': ['@scope/ai@2.0.0', '', { dependencies: { openai: '1.0.0' } }, 'sha512-b'],
      'nested/agent': [
        'agent@3.0.0',
        '',
        { optionalDependencies: { openai: '1.0.0' } },
        'sha512-c',
      ],
      wrapper: ['wrapper@4.0.0', '', { peerDependencies: { openai: '>=1' } }, 'sha512-d'],
      openai: ['openai@1.0.0', '', { peerDependencies: { zod: '^4' } }, 'sha512-e'],
    },
  })

  it('lists every package and workspace that names it in any dependency field', () => {
    expect(lockedDependents(lockfile, 'openai')).toEqual(['@scope/ai', 'agent', 'app', 'wrapper'])
    expect(lockedDependents(lockfile, 'zod')).toEqual(['@scope/sdk', 'openai'])
    expect(lockedDependents(lockfile, 'undici')).toEqual([])
  })
})

// A Pi upgrade that imports one more name from an SDK must fail here, not in a Run: the stand-in
// the main bundle resolves the SDK to exports only these names, from the SDK's lazy module file.
describe('the provider SDK imports of Pi', () => {
  it.each([
    ['openai', OPENAI_SDK_IMPORTS],
    ['@google/genai', GOOGLE_GENAI_SDK_IMPORTS],
    ['@anthropic-ai/sdk', ANTHROPIC_SDK_IMPORTS],
  ])('are, from %s, exactly the names its stand-in exports', (packageName, imports) => {
    expect(packageImports(piAiModules(), packageName)).toEqual({
      names: Object.keys(imports).toSorted(),
      unlisted: [],
    })
  })

  // The test above reads pi-ai's modules only. Bun installs a package with the dependencies it
  // declares and no others, so only a package that declares an SDK can import it: another one
  // here needs its modules read above too.
  it.each(['openai', '@google/genai', '@anthropic-ai/sdk'])(
    'are the only imports of %s, which only pi-ai depends on',
    (packageName) => {
      expect(lockedDependents(readFileSync('bun.lock', 'utf8'), packageName)).toEqual([
        '@earendil-works/pi-ai',
      ])
    },
  )
})
