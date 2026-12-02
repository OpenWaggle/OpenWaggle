import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformWithOxc } from 'vite'

/**
 * The development extension packages under `fixtures/extensions/`, and the install that copies one
 * into a project and builds it. A fixture's sources are TypeScript. Pi loads its Pi extension
 * entries as they are, so only the federated modules the renderer loads need building: each
 * `src/<name>.ts` becomes `modules/<name>.js` in the installed copy, which the manifest lists in
 * `builtArtifacts`. Nothing built is written into the repository.
 */

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_ROOT = path.join(REPOSITORY_ROOT, 'fixtures', 'extensions')

export const EXTENSION_QA_FIXTURE_IDS = [
  'openwaggle-reload-qa',
  'openwaggle-github-issues-overview',
] as const
export type ExtensionQaFixtureId = (typeof EXTENSION_QA_FIXTURE_IDS)[number]

/** Whether a fixture has federated modules to build, from `src/*.ts` into `modules/*.js`. */
const BUILDS_FEDERATED_MODULES = {
  'openwaggle-reload-qa': false,
  'openwaggle-github-issues-overview': true,
} as const satisfies Record<ExtensionQaFixtureId, boolean>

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
}
