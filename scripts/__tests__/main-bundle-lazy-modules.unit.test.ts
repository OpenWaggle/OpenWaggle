import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  lazyModuleStartupFailures,
  MAIN_LAZY_MODULE_FILES,
  mainLazyModuleFailures,
  missingPackagedLazyModules,
} from '../main-bundle-lazy-modules'
import {
  HIGHLIGHT_LANGUAGES_LAZY_MODULE,
  highlightFilesImportedBy,
} from '../vite/highlight-languages-lazy-module'
import {
  JITI_LAZY_MODULE,
  MAIN_LAZY_MODULES,
  mainBundleLoaderOf,
  packageOfModule,
  peerModuleSource,
} from '../vite/main-lazy-modules'
import { GOOGLE_GENAI_LAZY_MODULE, OPENAI_LAZY_MODULE } from '../vite/provider-sdk-lazy-modules'

/** A main bundle that loads every lazy module as the app does, minified as Rolldown writes it. */
function mainBundle(skip?: string) {
  return MAIN_LAZY_MODULES.filter((module) => module.fileName !== skip)
    .map(
      (module, index) =>
        `var m${index}=__esmMin(()=>{m${index}=\`${module.fileName}\`});load(X.default.join(__dirname,m${index}));`,
    )
    .join('\n')
}

const LAZY_MODULE_SOURCE =
  'var e=require(`node:fs`);async function read(){await import(`unpdf`)}exports.loadWebAccess=read;'

function build(
  overrides: {
    emitted?: readonly string[]
    main?: string
    modules?: readonly string[]
    lazy?: Record<string, string>
  } = {},
) {
  const files: Record<string, string> = {
    ...Object.fromEntries(MAIN_LAZY_MODULE_FILES.map((file) => [file, LAZY_MODULE_SOURCE])),
    ...overrides.lazy,
    'index.js': overrides.main ?? mainBundle(),
  }
  return {
    emitted: new Set(overrides.emitted ?? ['boot.js', 'index.js', ...MAIN_LAZY_MODULE_FILES]),
    chunks: [{ file: 'index.js', modules: overrides.modules ?? ['src/main/index.ts'] }],
    read: (file: string) => {
      const source = files[file]
      if (source === undefined) throw new Error(`read ${file}`)
      return source
    },
  }
}

describe('the main lazy modules check', () => {
  it('passes a build with every lazy module beside a main bundle that loads it by path', () => {
    expect(mainLazyModuleFailures(build())).toEqual([])
  })

  it.each(MAIN_LAZY_MODULE_FILES)('fails a build that did not emit %s', (file) => {
    const emitted = ['boot.js', 'index.js', ...MAIN_LAZY_MODULE_FILES.filter((n) => n !== file)]

    expect(mainLazyModuleFailures(build({ emitted }))).toEqual([
      expect.stringContaining(`out/main/${file} is missing`),
    ])
  })

  it.each(MAIN_LAZY_MODULE_FILES)('fails a main bundle that never loads %s', (file) => {
    expect(mainLazyModuleFailures(build({ main: mainBundle(file) }))).toEqual([
      expect.stringContaining(`No main chunk loads ${file} from path.join(__dirname, …)`),
    ])
  })

  it.each(MAIN_LAZY_MODULE_FILES)(
    'fails %s when it requires a package as soon as it loads',
    (file) => {
      const lazy = { [file]: 'var e=require(`linkedom`);exports.loadWebAccess=e;' }

      expect(mainLazyModuleFailures(build({ lazy }))).toEqual([
        expect.stringContaining(`out/main/${file} requires linkedom at its top level`),
      ])
    },
  )

  // The regression this guards: one static import of the fork from the main bundle's own source
  // puts the fork (3.0 MB as its own file) back into what every process reads at startup.
  it.each(
    MAIN_LAZY_MODULES.flatMap((module) =>
      module.owns.map((name) => ({ name, fileName: module.fileName })),
    ),
  )('fails a main chunk that holds a module of $name', ({ name, fileName }) => {
    const modules = [
      'src/main/index.ts',
      `node_modules/.bun/${name.replace('/', '+')}@1.0.0/node_modules/${name}/index.ts`,
    ]

    expect(mainLazyModuleFailures(build({ modules }))).toEqual([
      expect.stringContaining(`${name} belongs in ${fileName}`),
    ])
  })

  const HIGHLIGHT_JS = 'node_modules/.bun/highlight.js@10.7.3/node_modules/highlight.js'

  // Pi registers these on highlight.js's core when its syntax highlighting loads.
  it('passes a main chunk that holds the highlight.js files Pi imports at startup', () => {
    const modules = [
      'src/main/index.ts',
      `${HIGHLIGHT_JS}/lib/core.js`,
      `${HIGHLIGHT_JS}/lib/languages/bash.js`,
      `${HIGHLIGHT_JS}/lib/languages/typescript.js`,
    ]

    expect(mainLazyModuleFailures(build({ modules }))).toEqual([])
  })

  // The regression this guards: Pi's import of lib/index.js resolved to the package again puts
  // 170 languages (874 KiB) back into what every process reads at startup.
  it.each(['lib/languages/haskell.js', 'lib/index.js'])(
    'fails a main chunk that holds highlight.js %s, which Pi loads only for every language',
    (file) => {
      const modules = [
        'src/main/index.ts',
        `${HIGHLIGHT_JS}/lib/core.js`,
        `${HIGHLIGHT_JS}/${file}`,
      ]

      expect(mainLazyModuleFailures(build({ modules }))).toEqual([
        expect.stringContaining(
          `holds ${HIGHLIGHT_JS}/${file}: highlight.js belongs in ${HIGHLIGHT_LANGUAGES_LAZY_MODULE.fileName}`,
        ),
      ])
    },
  )
})

describe('a main bundle start', () => {
  function start(files: readonly string[]) {
    return [{ argv: ['host', 'start'], loaded: ['electron'], files, error: null }]
  }

  it.each(MAIN_LAZY_MODULE_FILES)('fails a start that loads %s', (file) => {
    expect(lazyModuleStartupFailures(start([file]))).toEqual([
      expect.stringContaining(
        `\`openwaggle host start\` loads ${file} while the main bundle starts`,
      ),
    ])
  })

  it('passes a start that loads no lazy module', () => {
    expect(lazyModuleStartupFailures(start([]))).toEqual([])
    expect(lazyModuleStartupFailures(start(['codemode-worker.js']))).toEqual([])
  })
})

describe('a packaged app', () => {
  it('holds every lazy module beside the main bundle in app.asar', () => {
    const packed = ['/out/main/index.js', ...MAIN_LAZY_MODULE_FILES.map((f) => `/out/main/${f}`)]

    expect(missingPackagedLazyModules(packed)).toEqual([])
  })

  it.each(MAIN_LAZY_MODULE_FILES)('is refused without %s', (file) => {
    expect(missingPackagedLazyModules(['/out/main/index.js', `/out/renderer/${file}`])).toContain(
      `/out/main/${file}`,
    )
  })
})

describe('a lazy module peer', () => {
  it('names the package of a module under node_modules, and none for source', () => {
    expect(
      packageOfModule(
        '/repo/node_modules/.bun/typebox@1.3.27/node_modules/typebox/build/index.mjs',
      ),
    ).toBe('typebox')
    expect(packageOfModule('/repo/node_modules/@earendil-works/pi-ai/dist/compat.js')).toBe(
      '@earendil-works/pi-ai',
    )
    expect(packageOfModule('/repo/src/main/index.ts')).toBeNull()
  })

  it('stands in for a package with the copy the main bundle handed over', () => {
    const peers = { packages: ['typebox'], slot: '/repo/src/peers.ts', slotExport: 'peer' }

    expect(peerModuleSource(peers, 'typebox')).toBe(
      'module.exports = require("/repo/src/peers.ts").peer("typebox");\n',
    )
  })
})

describe('a package the main bundle loads from a lazy module', () => {
  // Pi imports `jiti/static` once bundled and `jiti` otherwise: either one resolved to the package
  // puts jiti and its Babel transform (1.7 MB) back into what every process reads at startup.
  it.each(['jiti', 'jiti/static'])('resolves %s to the typed loader of jiti-module.js', (name) => {
    const loader = mainBundleLoaderOf(name)

    expect(loader).toBe(path.resolve('src/main/adapters/pi/jiti/jiti-static.ts'))
    expect(existsSync(String(loader))).toBe(true)
  })

  // Pi imports it in loadAllHighlightLanguages(): resolved to the package, it puts highlight.js's
  // full language set (874 KiB) back into what every process reads at startup.
  it('resolves highlight.js/lib/index.js to the typed loader of highlight-languages-module.js', () => {
    const loader = mainBundleLoaderOf('highlight.js/lib/index.js')

    expect(loader).toBe(path.resolve('src/main/adapters/pi/highlight/highlight-all-languages.ts'))
    expect(existsSync(String(loader))).toBe(true)
  })

  it.each([
    'jiti/native',
    'jiti/register',
    'typebox',
    '@openwaggle/web-access',
    'highlight.js/lib/core.js',
    'highlight.js/lib/languages/bash.js',
  ])('leaves %s to the resolver', (name) => {
    expect(mainBundleLoaderOf(name)).toBeNull()
  })

  // A jiti upgrade that moves its static entry would otherwise build the wrong file, or none.
  it('builds jiti-module.js from the file jiti exports as jiti/static', () => {
    const jitiRoot = path.dirname(path.dirname(JITI_LAZY_MODULE.entry))
    const manifest: unknown = JSON.parse(readFileSync(path.join(jitiRoot, 'package.json'), 'utf8'))

    expect(manifest).toMatchObject({
      name: 'jiti',
      exports: { './static': { import: `./${path.relative(jitiRoot, JITI_LAZY_MODULE.entry)}` } },
    })
  })

  // The file must register on the main bundle's core, so the core lib/index.js requires is the one
  // file it carries a stand-in for. A highlight.js upgrade that moves either would otherwise
  // bundle a second core the languages land on, unseen by Pi.
  it('builds highlight-languages-module.js from the lib/index.js of the highlight.js Pi imports, with a stand-in for its core', () => {
    const { entry, standIns } = HIGHLIGHT_LANGUAGES_LAZY_MODULE
    const highlightRoot = path.dirname(path.dirname(entry))
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(highlightRoot, 'package.json'), 'utf8'),
    )

    expect(manifest).toMatchObject({ name: 'highlight.js', main: './lib/index.js' })
    expect(path.relative(highlightRoot, entry)).toBe(path.join('lib', 'index.js'))
    expect(readFileSync(entry, 'utf8')).toMatch(/^var hljs = require\('\.\/core'\);$/mu)
    expect(standIns).toEqual([
      {
        specifier: 'highlight.js/lib/core.js',
        file: path.join(highlightRoot, 'lib', 'core.js'),
        module: path.resolve('src/main/adapters/pi/highlight/highlight-language-list.ts'),
      },
    ])
  })

  it('leaves in the main bundle only the highlight.js core and the 21 languages Pi registers at startup', () => {
    const shares = HIGHLIGHT_LANGUAGES_LAZY_MODULE.shares ?? []

    expect(shares).toHaveLength(22)
    expect(shares.filter((file) => !/^lib\/languages\/[a-z0-9-]+\.js$/u.test(file))).toEqual([
      'lib/core.js',
    ])
    expect(shares).toEqual(
      expect.arrayContaining(['lib/languages/bash.js', 'lib/languages/typescript.js']),
    )
  })

  it('reads the highlight.js files a module imports when it loads', () => {
    const source = [
      'import hljs from "highlight.js/lib/core.js";',
      'import bash from "highlight.js/lib/languages/bash.js";',
      'import { decode } from "./html.js";',
      '    void import("highlight.js/lib/index.js").then(() => resolve());',
    ].join('\n')

    expect(highlightFilesImportedBy(source)).toEqual(['lib/core.js', 'lib/languages/bash.js'])
  })

  // A file it could not read would leave the list short, and check:main-bundle would then blame the
  // main bundle for holding a file Pi imports at startup.
  it.each([
    ['in single quotes', "import hljs from 'highlight.js/lib/core.js';"],
    ['with named imports', 'import hljs, { HLJSApi } from "highlight.js/lib/core.js";'],
    ['for its side effects', 'import "highlight.js/lib/languages/bash.js";'],
    ['of the package itself', 'import hljs from "highlight.js";'],
  ])('refuses an import of highlight.js written %s, which it cannot read', (_form, statement) => {
    const source = `import hljs from "highlight.js/lib/core.js";\n${statement}`

    expect(() => highlightFilesImportedBy(source)).toThrow(
      'cannot read every highlight.js import of Pi',
    )
  })

  it('refuses a module that no longer imports the highlight.js core', () => {
    expect(() =>
      highlightFilesImportedBy('import bash from "highlight.js/lib/languages/bash.js";'),
    ).toThrow('cannot read every highlight.js import of Pi')
  })
})

describe('a provider SDK the main bundle loads from a lazy module', () => {
  // Pi's OpenAI APIs import `openai`: resolved to the package, it puts the SDK (466 KiB) back into
  // what every process reads at startup.
  it('resolves openai to the stand-in that loads openai-module.js', () => {
    const loader = mainBundleLoaderOf('openai')

    expect(loader).toBe(path.resolve('src/main/adapters/pi/openai/openai-sdk.ts'))
    expect(existsSync(String(loader))).toBe(true)
  })

  // Pi's Gemini and Vertex AI APIs import `@google/genai`: resolved to the package, it puts the
  // SDK (504 KiB) and the Google auth library it brings back into what every process reads.
  it('resolves @google/genai to the stand-in that loads google-genai-module.js', () => {
    const loader = mainBundleLoaderOf('@google/genai')

    expect(loader).toBe(path.resolve('src/main/adapters/pi/google-genai/google-genai-sdk.ts'))
    expect(existsSync(String(loader))).toBe(true)
  })

  // An SDK upgrade that moves its Node ESM entry would otherwise build the wrong file, or none.
  it('builds google-genai-module.js from the file @google/genai exports to a Node ESM import', () => {
    const root = path.dirname(path.dirname(path.dirname(GOOGLE_GENAI_LAZY_MODULE.entry)))
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

    expect(manifest).toMatchObject({
      name: '@google/genai',
      exports: {
        '.': { node: { import: `./${path.relative(root, GOOGLE_GENAI_LAZY_MODULE.entry)}` } },
      },
    })
  })

  it('builds openai-module.js from the file openai exports to an ESM import', () => {
    const root = path.dirname(OPENAI_LAZY_MODULE.entry)
    const manifest: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

    expect(manifest).toMatchObject({
      name: 'openai',
      exports: { '.': { default: `./${path.relative(root, OPENAI_LAZY_MODULE.entry)}` } },
    })
  })
})
