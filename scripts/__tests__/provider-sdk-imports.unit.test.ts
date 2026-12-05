import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { GOOGLE_GENAI_SDK_IMPORTS } from '../../src/main/adapters/pi/google-genai/google-genai-module-file'
import { OPENAI_SDK_IMPORTS } from '../../src/main/adapters/pi/openai/openai-module-file'
import { packageImports } from '../provider-sdk-imports'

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

// A Pi upgrade that imports one more name from an SDK must fail here, not in a Run: the stand-in
// the main bundle resolves the SDK to exports only these names, from the SDK's lazy module file.
describe('the provider SDK imports of Pi', () => {
  it.each([
    ['openai', OPENAI_SDK_IMPORTS],
    ['@google/genai', GOOGLE_GENAI_SDK_IMPORTS],
  ])('are, from %s, exactly the names its stand-in exports', (packageName, imports) => {
    expect(packageImports(piAiModules(), packageName)).toEqual({
      names: Object.keys(imports).toSorted(),
      unlisted: [],
    })
  })
})
