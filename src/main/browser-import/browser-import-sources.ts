import { Schema, SchemaCheck, unknownField } from '@shared/schema'
import { DatabaseSync } from 'node:sqlite'
import * as Effect from 'effect/Effect'
import type {
  BrowserImportSource,
  BrowserImportSourceProfile,
  BrowserImportUnavailableReason,
} from '@shared/types/browser-import'
import { BROWSER_IMPORT_LIMITS } from '@shared/types/browser-import'
import { homeDirectory, hostName } from '../adapters/platform/platform-info'
import { getBrowserImportPathEnv } from '../env'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { browserImportFilePermissionReason } from './browser-import-errors'
import {
  accessFailure,
  readLocalState,
  readSingletonLock,
  readTextOrNull,
  scanDirectories,
} from './browser-import-files'
import {
  BROWSER_IMPORT_SOURCES,
  type BrowserImportPathContext,
  type BrowserImportSourceDefinition,
  cookieDatabaseCandidates,
  isSafeBrowserProfileDirectory,
  parseFirefoxProfiles,
  resolveCookieDatabase,
} from './browser-import-source-definitions'
import { listSafariProfiles } from './safari-profile-discovery'
import { failureCode } from '../platform/platform-file-errors'

/** The profile list Chromium keeps in `Local State`: one entry per profile directory. */
const localStateProfilesSchema = Schema.Struct({
  profile: Schema.Struct({ info_cache: unknownField }),
})
const profileInfoSchema = Schema.Struct({ name: Schema.String })
const cookieCountRowSchema = Schema.Struct({
  count: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function listChromiumProfiles(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
) {
  const root = definition.userDataDirectory(context)
  if (root === undefined) return []
  let declared: BrowserImportSourceProfile[] = []
  const localState = await readLocalState(root)
  if (localState === 'too-large') return []
  try {
    const state: unknown = localState === null ? null : JSON.parse(localState)
    const cache = Schema.is(localStateProfilesSchema)(state) ? state.profile.info_cache : undefined
    if (isRecord(cache)) {
      declared = Object.entries(cache).flatMap(([directory, info]) => {
        if (!isSafeBrowserProfileDirectory(directory)) return []
        const name = Schema.is(profileInfoSchema)(info) ? info.name.trim() : ''
        return [{ directory, name: name || directory }]
      })
    }
  } catch {
    declared = []
  }
  if (declared.length === 0 && definition.directProfileName) {
    const directDatabase = await resolveCookieDatabase(definition, context, '.')
    if (directDatabase) {
      const profile = { directory: '.', name: definition.directProfileName }
      const cookieCount = countProfileCookies(definition, directDatabase)
      return [cookieCount === undefined ? profile : { ...profile, cookieCount }]
    }
  }
  const candidates = declared.length > 0 ? declared : await scanDirectories(root)
  const profiles = await filterProfilesWithCookieDatabase(definition, context, candidates)
  return profiles
}

async function filterProfilesWithCookieDatabase(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
  profiles: readonly BrowserImportSourceProfile[],
) {
  const found = await Promise.all(
    profiles.slice(0, BROWSER_IMPORT_LIMITS.SOURCE_PROFILES).map(async (profile) => {
      const database = await resolveCookieDatabase(definition, context, profile.directory)
      if (!database) return undefined
      const cookieCount = countProfileCookies(definition, database)
      return cookieCount === undefined ? profile : { ...profile, cookieCount }
    }),
  )
  return found.filter((profile) => profile !== undefined)
}

function countProfileCookies(definition: BrowserImportSourceDefinition, databasePath: string) {
  if (definition.engine === 'safari') return undefined
  let database: DatabaseSync | undefined
  try {
    database = new DatabaseSync(databasePath, { readOnly: true })
    const query =
      definition.engine === 'firefox'
        ? "SELECT count(*) AS count FROM moz_cookies WHERE originAttributes = ''"
        : 'SELECT count(*) AS count FROM cookies'
    const row: unknown = database.prepare(query).get()
    return Schema.is(cookieCountRowSchema)(row) ? row.count : undefined
  } catch {
    return undefined
  } finally {
    database?.close()
  }
}

async function listFirefoxProfilesInRoot(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
  root: string,
) {
  const rootedDefinition = { ...definition, userDataDirectory: () => root }
  const profilesIni = await readTextOrNull(platformPath().join(root, 'profiles.ini'))
  let declared: BrowserImportSourceProfile[]
  try {
    declared = profilesIni === null ? [] : parseFirefoxProfiles(profilesIni, root)
  } catch {
    declared = []
  }
  const filtered = await filterProfilesWithCookieDatabase(rootedDefinition, context, declared)
  if (filtered.length > 0) return filtered
  const path = platformPath()
  const scanRoot = context.platform === 'linux' ? root : path.join(root, 'Profiles')
  const scanned = await scanDirectories(scanRoot)
  const candidates = scanned.map((profile) => ({
    ...profile,
    directory:
      context.platform === 'linux' ? profile.directory : path.join('Profiles', profile.directory),
  }))
  return filterProfilesWithCookieDatabase(rootedDefinition, context, candidates)
}

async function listFirefoxProfiles(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
) {
  const root = definition.userDataDirectory(context)
  if (root === undefined) return []
  if (context.platform !== 'linux') {
    return listFirefoxProfilesInRoot(definition, context, root)
  }
  const path = platformPath()
  const snapRoot = path.join(context.home, 'snap', 'firefox', 'common', '.mozilla', 'firefox')
  const profiles = new Map<string, BrowserImportSourceProfile>()
  for (const candidateRoot of [root, snapRoot]) {
    const found = await listFirefoxProfilesInRoot(definition, context, candidateRoot)
    for (const profile of found) {
      const absolute = path.resolve(candidateRoot, profile.directory)
      if (profiles.has(absolute)) continue
      profiles.set(absolute, candidateRoot === root ? profile : { ...profile, directory: absolute })
    }
  }
  return [...profiles.values()].slice(0, BROWSER_IMPORT_LIMITS.SOURCE_PROFILES)
}

function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    return !(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ESRCH'
    )
  }
}

async function chromiumSourceIsRunning(root: string, platform: NodeJS.Platform) {
  if (platform === 'win32') return false
  const target = await readSingletonLock(root)
  if (target === null) return false
  if (target === undefined) return true
  const separator = target.lastIndexOf('-')
  if (separator <= 0) return true
  if (target.slice(0, separator) !== hostName()) return true
  const pidText = target.slice(separator + 1)
  if (!/^\d+$/u.test(pidText)) return true
  const pid = Number(pidText)
  return Number.isSafeInteger(pid) && pid > 0 ? processIsAlive(pid) : true
}

async function sourcePermissionDenied(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
  root: string,
) {
  const candidates = [root, ...cookieDatabaseCandidates(definition, context, 'Default')]
  // Checked at once; the first candidate in order with a permission reason decides.
  const failures = await runPlatformEffect(
    Effect.forEach(candidates, accessFailure, { concurrency: 'unbounded' }),
  )
  for (const failure of failures) {
    if (failure === undefined) continue
    const reason = browserImportFilePermissionReason(
      definition.id,
      context.platform,
      failureCode(failure),
    )
    if (reason) return reason
  }
  return undefined
}

function unavailableSource(
  definition: BrowserImportSourceDefinition,
  unavailable: BrowserImportUnavailableReason,
  profiles: readonly BrowserImportSourceProfile[] = [],
) {
  const source: BrowserImportSource = {
    id: definition.id,
    name: definition.name,
    profiles,
    unavailable,
  }
  return source
}

async function listSourceProfiles(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
) {
  if (definition.engine === 'chromium') return listChromiumProfiles(definition, context)
  if (definition.engine === 'firefox') return listFirefoxProfiles(definition, context)
  const root = definition.userDataDirectory(context)
  if (root === undefined) return [] satisfies readonly BrowserImportSourceProfile[]
  return filterProfilesWithCookieDatabase(definition, context, await listSafariProfiles(root))
}

async function profileDatabasePermissionDenied(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
  profile: BrowserImportSourceProfile,
) {
  const database = await resolveCookieDatabase(definition, context, profile.directory)
  const failure = database ? await runPlatformEffect(accessFailure(database)) : undefined
  return failure === undefined
    ? false
    : browserImportFilePermissionReason(definition.id, context.platform, failureCode(failure))
}

async function inspectBrowserImportSource(
  definition: BrowserImportSourceDefinition,
  context: BrowserImportPathContext,
) {
  if (!definition.platforms.includes(context.platform)) {
    return unavailableSource(definition, 'unsupported-platform')
  }
  const root = definition.userDataDirectory(context)
  if (root === undefined) return unavailableSource(definition, 'unsupported-platform')
  const sourcePermissionFailure = await sourcePermissionDenied(definition, context, root)
  if (sourcePermissionFailure) {
    return unavailableSource(definition, sourcePermissionFailure)
  }
  const profiles = await listSourceProfiles(definition, context)
  if (profiles.length === 0) return unavailableSource(definition, 'not-installed')
  if (definition.engine === 'chromium' && (await chromiumSourceIsRunning(root, context.platform))) {
    return unavailableSource(definition, 'browser-running', profiles)
  }
  const firstProfile = profiles[0]
  const profilePermissionFailure = firstProfile
    ? await profileDatabasePermissionDenied(definition, context, firstProfile)
    : undefined
  if (profilePermissionFailure) {
    return unavailableSource(definition, profilePermissionFailure, profiles)
  }
  const source: BrowserImportSource = { id: definition.id, name: definition.name, profiles }
  return source
}

export async function listBrowserImportSources(
  context: BrowserImportPathContext = defaultBrowserImportPathContext(),
) {
  return Promise.all(
    BROWSER_IMPORT_SOURCES.filter((definition) =>
      definition.platforms.includes(context.platform),
    ).map((definition) => inspectBrowserImportSource(definition, context)),
  )
}

export function defaultBrowserImportPathContext() {
  return { home: homeDirectory(), platform: process.platform, ...getBrowserImportPathEnv() }
}
