import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import {
  EXTENSION_QA_FIXTURE_IDS,
  type ExtensionQaFixtureId,
  installExtensionQaFixture,
  isExtensionQaFixtureId,
} from './extension-qa-fixtures'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPOSITORY_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..')
const DEFAULT_FIXTURE_EXTENSION_IDS = [
  'openwaggle-github-issues-overview',
] as const satisfies readonly ExtensionQaFixtureId[]

const PROJECT_EXTENSION_ROOT = path.join(
  REPOSITORY_ROOT,
  ...OPENWAGGLE_EXTENSION.PROJECT_ROOT_SEGMENTS,
)
const ALL_FIXTURES_ARG = 'all'
/** `--out <folder>`: builds one fixture into a folder of its own, for a folder install. */
const OUT_OPTION = '--out'
const USER_ARG_OFFSET = 2

function fixtureIdsFromArgs(args: readonly string[]) {
  if (args.length === 0) {
    return DEFAULT_FIXTURE_EXTENSION_IDS
  }

  if (args.includes(ALL_FIXTURES_ARG)) {
    return EXTENSION_QA_FIXTURE_IDS
  }

  return args.filter(isExtensionQaFixtureId)
}

function unsupportedFixtureIds(args: readonly string[]) {
  return args.filter(
    (fixtureId) => fixtureId !== ALL_FIXTURES_ARG && !isExtensionQaFixtureId(fixtureId),
  )
}

async function installFixture(fixtureId: ExtensionQaFixtureId) {
  const fixtureTargetPath = path.join(PROJECT_EXTENSION_ROOT, fixtureId)
  await installExtensionQaFixture(fixtureId, fixtureTargetPath)
  console.info(`Installed ${fixtureId} at ${fixtureTargetPath}`)
}

/** Builds the one named fixture into `folder`, ready for `openwaggle extensions install <folder>`. */
async function installFixtureFolder(fixtureIds: readonly ExtensionQaFixtureId[], folder: string) {
  const [fixtureId, ...others] = fixtureIds
  if (fixtureId === undefined || others.length > 0) {
    throw new Error(`${OUT_OPTION} builds one fixture; name exactly one.`)
  }
  const target = path.resolve(folder)
  await installExtensionQaFixture(fixtureId, target)
  console.info(`Built ${fixtureId} at ${target}`)
  console.info(`Install it with: openwaggle extensions install ${target}`)
}

async function main() {
  const args = process.argv.slice(USER_ARG_OFFSET)
  const outIndex = args.indexOf(OUT_OPTION)
  const outFolder = outIndex === -1 ? null : args[outIndex + 1]
  if (outFolder === undefined) throw new Error(`${OUT_OPTION} needs a folder.`)
  const userArgs =
    outIndex === -1 ? args : args.filter((_, index) => index !== outIndex && index !== outIndex + 1)
  const unsupportedIds = unsupportedFixtureIds(userArgs)
  if (unsupportedIds.length > 0) {
    throw new Error(`Unknown extension QA fixture: ${unsupportedIds.join(', ')}`)
  }

  const fixtureIds = fixtureIdsFromArgs(userArgs)
  if (outFolder !== null) {
    await installFixtureFolder(fixtureIds, outFolder)
    return
  }
  await mkdir(PROJECT_EXTENSION_ROOT, { recursive: true })
  for (const fixtureId of fixtureIds) {
    await installFixture(fixtureId)
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  process.exitCode = 1
})
