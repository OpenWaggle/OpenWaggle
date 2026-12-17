import { describe, expect, it } from 'vitest'
import {
  type PiAiManifest,
  piAiEntryModules,
  piAiExportFile,
  piAiSpecifiersIn,
  piProviderApisPlan,
} from '../vite/pi-provider-apis-plan'

/** A small dist shaped like pi-ai's: providers that register APIs loaded with `import()`. */
const DIST: Readonly<Record<string, string>> = {
  'index.js': 'export * from "./providers/all.js"; export * from "./models.js";',
  'models.js': 'export function calculateCost() {}',
  'providers/all.js':
    'import "./openai.js"; import "./images.js"; import { bedrockApi } from "../api/bedrock.lazy.js";',
  'providers/openai.js':
    'import { completionsApi } from "../api/completions.lazy.js"; import { responsesApi } from "../api/responses.lazy.js"; import { cost } from "../utils/cost.js";',
  'providers/images.js':
    'export const load = () => import("../api/image-chat.js"); export const read = () => import("../utils/late.js");',
  'providers/data/catalog.json': '{"not": "javascript"}',
  'api/lazy.js':
    'import { EventStream } from "../utils/event-stream.js"; export function lazyApi() {}',
  'api/completions.lazy.js':
    'import { lazyApi } from "./lazy.js"; export const completionsApi = () => lazyApi(() => import("./completions.js"));',
  'api/responses.lazy.js':
    'import { lazyApi } from "./lazy.js"; export const responsesApi = () => lazyApi(() => import("./responses.js"));',
  'api/bedrock.lazy.js':
    'export const bedrockApi = (name) => import(new URL(name, import.meta.url).href);',
  'api/completions.js':
    'import OpenAI from "openai"; import { calculateCost } from "../models.js"; import { shared } from "./responses-shared.js"; import { only } from "./completions-only.js"; import "node:crypto";',
  'api/completions-only.js': 'import "../providers/data/catalog.json"; export const only = 1;',
  'api/responses.js':
    'import OpenAI from "openai"; import { shared } from "./responses-shared.js";',
  'api/responses-shared.js': 'export const shared = 1;',
  'api/image-chat.js':
    'import { cost } from "../utils/cost.js"; export function generateImages() {}',
  'utils/event-stream.js': 'export class EventStream {}',
  'utils/cost.js': 'export const cost = 1;',
  'utils/late.js': 'export const late = 1;',
}

const MODULES = Object.keys(DIST).filter((file) => file.endsWith('.js'))

function planOf(roots: readonly string[]) {
  return piProviderApisPlan(
    (file) => {
      const source = DIST[file]
      if (source === undefined) throw new Error(`No ${file} in the dist.`)
      return source
    },
    roots,
    MODULES,
  )
}

describe('the plan of which pi-ai modules only its provider APIs use', () => {
  // responses.js is an entry another Pi package imports by specifier, as pi-coding-agent's
  // compaction imports pi-ai's openai-responses.
  const plan = planOf(['index.js', 'api/responses.js'])

  it('moves each API only an `import()` of a literal reaches, whoever calls it', () => {
    expect(plan.apis).toEqual(['api/completions.js', 'api/image-chat.js'])
    expect(plan.apiImports).toEqual([
      { importer: 'api/completions.lazy.js', file: 'api/completions.js' },
      { importer: 'providers/images.js', file: 'api/image-chat.js' },
    ])
  })

  // Not moved: an API an entry imports itself, one loaded from a computed path (Bedrock), and an
  // `import()` of a module that is not an API.
  it('gives the module the APIs and what only they reach, a JSON module included', () => {
    expect(plan.owned).toEqual([
      'api/completions-only.js',
      'api/completions.js',
      'api/image-chat.js',
      'providers/data/catalog.json',
    ])
  })

  it('lists the modules the main bundle keeps that the module imports, and its packages', () => {
    expect(plan.shared).toEqual(['api/responses-shared.js', 'models.js', 'utils/cost.js'])
    expect(plan.imported).toEqual(['node:crypto', 'openai'])
  })

  it('moves an API the entries reach only through its `import()`', () => {
    expect(planOf(['index.js']).apis).toEqual([
      'api/completions.js',
      'api/image-chat.js',
      'api/responses.js',
    ])
  })
})

const MANIFEST: PiAiManifest = {
  exports: {
    '.': { import: './dist/index.js' },
    './compat': { import: './dist/compat.js' },
    './providers/*': { import: './dist/providers/*.js' },
    './api/*': { import: './dist/api/*.js' },
  },
  sideEffects: ['./dist/compat.js', './dist/images.js'],
}

describe("pi-ai's entry points", () => {
  it.each([
    ['', 'index.js'],
    ['compat', 'compat.js'],
    ['providers/all', 'providers/all.js'],
    ['api/openai-responses', 'api/openai-responses.js'],
  ])('resolves the subpath %j to %s', (subpath, file) => {
    expect(piAiExportFile(MANIFEST, subpath)).toBe(file)
  })

  it('fails on a subpath pi-ai does not export', () => {
    expect(() => piAiExportFile(MANIFEST, 'oauth')).toThrow('pi-ai exports no ./oauth.')
  })

  it('takes every entry with no wildcard, the side effect modules and what other packages import', () => {
    expect(
      piAiEntryModules(MANIFEST, [
        '@earendil-works/pi-ai',
        '@earendil-works/pi-ai/api/openai-responses',
      ]),
    ).toEqual(['api/openai-responses.js', 'compat.js', 'images.js', 'index.js'])
  })

  it('reads the specifiers of pi-ai a built module imports, not one quoted inside a string', () => {
    const source = [
      'import { a } from "@earendil-works/pi-ai";',
      "import('@earendil-works/pi-ai/utils/sse')",
      'const text = "import \\"@earendil-works/pi-ai/models\\"";',
      'import "@earendil-works/pi-ai-other";',
    ].join('\n')

    expect(piAiSpecifiersIn(source)).toEqual([
      '@earendil-works/pi-ai',
      '@earendil-works/pi-ai/utils/sse',
    ])
  })
})
