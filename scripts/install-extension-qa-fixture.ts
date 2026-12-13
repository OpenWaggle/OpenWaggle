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

async function main() {
  const userArgs = process.argv.slice(USER_ARG_OFFSET)
  const unsupportedIds = unsupportedFixtureIds(userArgs)
  if (unsupportedIds.length > 0) {
    throw new Error(`Unknown extension QA fixture: ${unsupportedIds.join(', ')}`)
  }

  const fixtureIds = fixtureIdsFromArgs(userArgs)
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
