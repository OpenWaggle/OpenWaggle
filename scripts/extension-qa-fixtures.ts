import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, transformWithOxc } from 'vite'

/**
 * The development extension packages under `fixtures/extensions/`, and the install that copies one
 * into a project and builds it. A fixture's sources are TypeScript. Pi loads its Pi extension
 * entries as they are, so only the federated modules the renderer loads need building: each
 * `src/<name>.ts` becomes `modules/<name>.js` in the installed copy, which the manifest lists in
 * `builtArtifacts`. A fixture that imports values from `@openwaggle/extension-sdk` has its entries
 * bundled instead, each into one self-contained module, as an author's build would: OpenWaggle runs
 * a `trusted.main` module from a staged copy of the package with no `node_modules` beside it.
 * Nothing built is written into the repository.
 */

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_ROOT = path.join(REPOSITORY_ROOT, 'fixtures', 'extensions')

export const EXTENSION_QA_FIXTURE_IDS = [
  'openwaggle-reload-qa',
  'openwaggle-github-issues-overview',
  'openwaggle-memory-notebook',
] as const
export type ExtensionQaFixtureId = (typeof EXTENSION_QA_FIXTURE_IDS)[number]

/** Whether a fixture has federated modules to build, from `src/*.ts` into `modules/*.js`. */
const BUILDS_FEDERATED_MODULES = {
  'openwaggle-reload-qa': false,
  'openwaggle-github-issues-overview': true,
  'openwaggle-memory-notebook': false,
} as const satisfies Record<ExtensionQaFixtureId, boolean>

/** A TypeScript entry bundled with what it imports into one ES module the manifest lists. */
interface BundledEntry {
  readonly entry: string
  readonly output: string
}

/** The entries each fixture bundles, by package-relative path. */
const BUNDLED_ENTRIES = {
  'openwaggle-reload-qa': [],
  'openwaggle-github-issues-overview': [],
  'openwaggle-memory-notebook': [
    { entry: 'main/activate.ts', output: 'dist/main.mjs' },
    { entry: 'settings/notebook-settings.ts', output: 'dist/settings.js' },
  ],
} as const satisfies Record<ExtensionQaFixtureId, readonly BundledEntry[]>

const EXTENSION_SDK_ENTRY = path.join(
  REPOSITORY_ROOT,
  'packages',
  'extension-sdk',
  'src',
  'index.ts',
)

const MODULE_SOURCE_DIRECTORY = 'src'
const MODULE_OUTPUT_DIRECTORY = 'modules'
const TYPESCRIPT_EXTENSION = '.ts'
const MODULE_EXTENSION = '.js'

export function isExtensionQaFixtureId(value: string): value is ExtensionQaFixtureId {
  return EXTENSION_QA_FIXTURE_IDS.some((fixtureId) => fixtureId === value)
}

/** The fixture's package folder in the repository: its sources, with nothing built. */
export function extensionQaFixtureSourcePath(fixtureId: ExtensionQaFixtureId) {
  return path.join(FIXTURE_ROOT, fixtureId)
}

/**
 * Compiles one federated module. Each module stays its own file, as the renderer imports a
 * module's relative imports by path, so `./github-api.ts` becomes `./github-api.js`.
 */
async function buildFederatedModule(sourceFile: string, outputFile: string) {
  const source = await readFile(sourceFile, 'utf8')
  const result = await transformWithOxc(source, sourceFile, {
    sourcemap: false,
    tsconfig: false,
    typescript: { rewriteImportExtensions: 'rewrite' },
  })
  await writeFile(outputFile, result.code, 'utf8')
}

async function buildFederatedModules(packagePath: string) {
  const sourceDirectory = path.join(packagePath, MODULE_SOURCE_DIRECTORY)
  const outputDirectory = path.join(packagePath, MODULE_OUTPUT_DIRECTORY)
  const sourceNames = (await readdir(sourceDirectory)).filter((name) =>
    name.endsWith(TYPESCRIPT_EXTENSION),
  )
  await mkdir(outputDirectory, { recursive: true })
  await Promise.all(
    sourceNames.map((name) =>
      buildFederatedModule(
        path.join(sourceDirectory, name),
        path.join(
          outputDirectory,
          `${path.basename(name, TYPESCRIPT_EXTENSION)}${MODULE_EXTENSION}`,
        ),
      ),
    ),
  )
}

/** Bundles one entry, the SDK from the repository's source, into the file the manifest lists. */
async function bundleEntry(packagePath: string, bundled: BundledEntry) {
  const output = await build({
    configFile: false,
    envDir: false,
    logLevel: 'warn',
    publicDir: false,
    root: packagePath,
    resolve: {
      alias: [{ find: /^@openwaggle\/extension-sdk$/u, replacement: EXTENSION_SDK_ENTRY }],
    },
    build: {
      write: false,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: false,
      sourcemap: false,
      lib: { entry: path.join(packagePath, bundled.entry), formats: ['es'] },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
  const outputs = Array.isArray(output) ? output : [output]
  const chunks = outputs.flatMap((result) =>
    'output' in result ? result.output.filter((file) => file.type === 'chunk') : [],
  )
  const [chunk, ...others] = chunks
  if (chunk === undefined || others.length > 0) {
    throw new Error(`${bundled.entry} must bundle into one module; it built ${chunks.length}.`)
  }
  const outputFile = path.join(packagePath, bundled.output)
  await mkdir(path.dirname(outputFile), { recursive: true })
  await writeFile(outputFile, chunk.code, 'utf8')
}

/**
 * Replaces `targetPath` with the fixture package and builds what its manifest lists as built, so
 * the copy is a prebuilt package OpenWaggle discovers without diagnostics.
 */
export async function installExtensionQaFixture(
  fixtureId: ExtensionQaFixtureId,
  targetPath: string,
) {
  await rm(targetPath, { recursive: true, force: true })
  await mkdir(path.dirname(targetPath), { recursive: true })
  await cp(extensionQaFixtureSourcePath(fixtureId), targetPath, { recursive: true })
  if (BUILDS_FEDERATED_MODULES[fixtureId]) {
    await buildFederatedModules(targetPath)
  }
  for (const bundled of BUNDLED_ENTRIES[fixtureId]) {
    await bundleEntry(targetPath, bundled)
  }
}
