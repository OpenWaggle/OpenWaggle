/**
 * The installed packages the packaged app loads at run time, for every desktop shell's packaging.
 *
 * The main build bundles every dependency it can (`BUNDLED_DEPS`, scripts/vite/main-externals.ts),
 * so the app needs from `node_modules` only the externals the build leaves to it (native modules,
 * WASM readers, packages that locate files beside themselves), the bundled packages a worker
 * resolves by path, and everything those depend on at run time. The rest, such as Effect, Pi and
 * the provider SDKs, is inside the main bundle; shipping their installed copies too added about
 * 80 MB to the installed app and every update.
 *
 * A package outside that closure may still be read for a few files: Pi resolves its README, docs,
 * examples, themes and HTML export templates from its package directory
 * (src/main/adapters/pi/pi-package-directory.ts). Inside the closure, some packages ship builds for
 * other runtimes that Node never resolves (`PACKAGE_UNLOADED_FILES`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { decodeUnknownOrThrow, parseJsonUnknown, Schema } from '../src/shared/schema'

/**
 * Bundled packages the attachment parser worker resolves from `node_modules` when it loads
 * (src/main/utils/attachment-parser-worker.ts), so a package without them fails to parse.
 */
export const RUNTIME_RESOLVED_PACKAGES = ['jszip', 'mammoth', 'unpdf'] as const

/** Files of bundled packages that their bundled code reads from the package directory. */
export const BUNDLED_PACKAGE_ASSETS: Readonly<Record<string, readonly string[]>> = {
  '@earendil-works/pi-coding-agent': [
    'package.json',
    'README.md',
    'docs',
    'examples',
    'dist/core/export-html',
    'dist/modes/interactive/theme',
    'dist/modes/interactive/assets',
  ],
}

/**
 * The Electron runtime provides the `electron` module; the npm package only downloads its binary,
 * so it and its dependencies never ship (package-closure.ts skips it too).
 */
export const ELECTRON_PACKAGE = 'electron'

/**
 * Packages the app installs but never loads, so neither they nor what only they depend on ship:
 * transformers.js's Node build runs inference through onnxruntime-node, not the web runtime.
 */
export const UNLOADED_PACKAGES: ReadonlySet<string> = new Set(['onnxruntime-web'])

/**
 * Files of shipped packages that the app never loads, as globs relative to the package directory.
 * Each package's entry points are what Node resolves from a CommonJS `require` or a dynamic
 * `import()` of the bare name; the rest are builds for browsers, bundlers or other module systems.
 *
 * - lucide: the app loads only the minified UMD build, from `node_modules` on first use
 *   (src/main/inline-visualization-assets/lucide-runtime.ts): as a script for inline
 *   visualizations and the visualize skill, and with `require` for extension panel icons. Nothing
 *   requires the bare name, so the CommonJS `main`, the ESM build and the unminified UMD never load.
 * - transformers.js: the embedding process loads the file `require.resolve` returns
 *   (`transformers.node.cjs`, src/main/adapters/session-embedding-process.ts) and the voice
 *   handler the file `import()` resolves (`transformers.node.mjs`, src/main/ipc/voice-handler.ts);
 *   the rest are web and minified builds, the ONNX web runtime's loader and the TypeScript sources.
 * - underscore: mammoth requires the package, whose Node `require` export is `underscore-node.cjs`.
 * - zlibjs: only tesseract.js's browser worker requires it (`bin/node-zlib.js` is its `main`).
 * - tesseract.js-core: the attachment parser starts tesseract.js with `legacyCore`
 *   (src/main/utils/ocr-worker-options.ts), so it loads the full core, `tesseract-core-relaxedsimd`
 *   or `tesseract-core` without WASM SIMD. The `*-lstm` cores, the SIMD-only core (Electron's V8
 *   enables relaxed SIMD wherever it enables SIMD) and the browser builds with their WASM inlined
 *   (`*.wasm.js`) never load. `packaged-ocr-core.integration.test.ts` runs the loader to check.
 * - playwright-core: Browser preview attaches over CDP; `lib/vite` holds the trace viewer,
 *   recorder and HTML report web apps of Playwright's own tooling.
 * - heic-decode and libheif-js: the HEIC decode worker (src/main/utils/heic-image-conversion.ts)
 *   requires `heic-decode/lib.js` with libheif's plain emscripten loader,
 *   `libheif-js/libheif-wasm/libheif.js`, and hands it `libheif.wasm` read as a file. Neither
 *   package's entry point loads: `heic-decode`'s `index.js` and `libheif-js`'s `wasm-bundle.js`
 *   pick `libheif-bundle.js`, the same wasm inlined as base64 (a third larger), and `index.js` the
 *   non-wasm `libheif/` build. Those, `wasm.js`, the ESM twin and the TypeScript sources are
 *   pruned; what ships is what the worker loads, plus each package's license and manifest.
 */
export const PACKAGE_UNLOADED_FILES: Readonly<Record<string, readonly string[]>> = {
  lucide: ['dist/cjs', 'dist/esm', 'dist/umd/!(lucide.min.js)'],
  '@huggingface/transformers': [
    'src',
    'types',
    'dist/!(transformers.node.cjs|transformers.node.mjs)',
  ],
  'heic-decode': ['index.js'],
  'libheif-js': [
    'index.js',
    'wasm.js',
    'wasm-bundle.js',
    'libheif',
    'libheif-wasm/libheif-bundle.js',
    'libheif-wasm/libheif-bundle.mjs',
    'libheif-wasm/libheif.d.ts',
  ],
  underscore: ['!(package.json|underscore-node.cjs|underscore-node-f.cjs)'],
  zlibjs: ['bin/!(node-zlib.js)'],
  'tesseract.js-core': [
    '*.wasm.js',
    'tesseract-core{-lstm,-simd,-simd-lstm,-relaxedsimd-lstm}.{js,wasm}',
  ],
  'playwright-core': ['lib/vite'],
}

export interface PackageManifest {
  readonly dependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
}

const dependencyMap = Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
/** The dependency fields of a `package.json`; the rest is not read. */
const packageManifestSchema = Schema.Struct({
  dependencies: dependencyMap,
  optionalDependencies: dependencyMap,
  peerDependencies: dependencyMap,
  peerDependenciesMeta: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        optional: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
})

export function readManifest(directory: string) {
  const file = path.join(directory, 'package.json')
  try {
    const manifest: PackageManifest = decodeUnknownOrThrow(
      packageManifestSchema,
      parseJsonUnknown(fs.readFileSync(file, 'utf8')),
    )
    return manifest
  } catch (error) {
    throw new Error(`${file} has no readable dependency fields`, { cause: error })
  }
}

/** What a package needs at run time: dependencies, optional ones and required peers. */
export function runtimeDependencyNames(manifest: PackageManifest) {
  const peers = Object.keys(manifest.peerDependencies ?? {}).filter(
    (name) => manifest.peerDependenciesMeta?.[name]?.optional !== true,
  )
  return [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...peers,
  ]
}

/**
 * Node's lookup of `name` from a package directory: `<ancestor>/node_modules/<name>` from the
 * directory up. Works for the isolated linker's store (`node_modules/.bun/<id>/node_modules`) and a
 * hoisted tree alike. An optional dependency for another platform is simply not installed.
 */
export function resolvePackageDirectory(name: string, fromDirectory: string) {
  let directory = fromDirectory
  let parent = path.dirname(directory)
  while (directory !== parent) {
    if (path.basename(directory) !== 'node_modules') {
      const candidate = path.join(directory, 'node_modules', name)
      if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate)
    }
    directory = parent
    parent = path.dirname(directory)
  }
  return undefined
}

/** The names of every package reachable from `roots` without passing `skip`, from `projectRoot`. */
export function packageClosure(
  roots: readonly string[],
  projectRoot: string,
  skip: ReadonlySet<string> = new Set(),
) {
  const names = new Set<string>()
  const visited = new Set<string>()
  const pending = roots.map((name) => ({ name, from: projectRoot }))
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (skip.has(next.name)) continue
    const directory = resolvePackageDirectory(next.name, next.from)
    if (!directory) continue
    names.add(next.name)
    if (visited.has(directory)) continue
    visited.add(directory)
    for (const dependency of runtimeDependencyNames(readManifest(directory))) {
      pending.push({ name: dependency, from: directory })
    }
  }
  return names
}

export interface PackagedRuntimePackages {
  /** Packages whose installed files the app loads. */
  readonly runtime: ReadonlySet<string>
  /**
   * Installed production packages the app never loads from `node_modules`, apart from the assets
   * of bundled ones (`BUNDLED_PACKAGE_ASSETS`).
   */
  readonly unshipped: readonly string[]
}

/**
 * Splits the production dependency tree of `projectRoot` into the packages the app loads and the
 * ones it does not: those only the bundle contains and `UNLOADED_PACKAGES` with what only they
 * need. `externals` are the main build's externals.
 */
export function packagedRuntimePackages(projectRoot: string, externals: readonly string[]) {
  const manifest = readManifest(projectRoot)
  const production = packageClosure(
    [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ],
    projectRoot,
  )
  // `electron` is the Electron runtime's own module; the npm package only downloads its binary,
  // so its closure (@electron/get, undici and the rest) ships nothing.
  const runtime = packageClosure(
    [...externals.filter((name) => name !== ELECTRON_PACKAGE), ...RUNTIME_RESOLVED_PACKAGES],
    projectRoot,
    UNLOADED_PACKAGES,
  )
  const unshipped = [...production]
    .filter((name) => !runtime.has(name))
    .sort((left, right) => left.localeCompare(right))
  const packages: PackagedRuntimePackages = { runtime, unshipped }
  return packages
}
