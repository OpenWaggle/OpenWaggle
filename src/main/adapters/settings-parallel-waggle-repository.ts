import {
  type PiWaggleSettingsFields,
  updatePiWaggleSettingsFields,
} from '@openwaggle/pi-waggle/preset-storage'
import {
  DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
  MAX_LINEUPS_PER_FILE,
} from '@shared/constants/parallel-waggle'
import { LineupId } from '@shared/types/brand'
import type {
  Lineup,
  LineupInput,
  ParallelWaggleDefaultLineups,
  ParallelWaggleDefaults,
} from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import {
  DEFAULT_LINEUP_KEY,
  DEFAULTS_KEY,
  LINEUPS_KEY,
  PARALLEL_KEY,
  REMOVED_KEY,
  lowerLineups,
  parallelSettings,
  readDefaultLineupId,
  readDefaults,
  readLegacyTolerantly,
  readScope,
  readScopes,
  readSettings,
  readTolerantly,
  visibleLineups,
  type ScopeSettings,
  type StoredEntry,
  type StoredSettings,
} from './parallel-waggle-settings-files'
import {
  projectWaggleFiles,
  userWaggleFiles,
  waggleFilesOf,
  withRemoved,
} from './waggle-settings-paths'

/**
 * Changes one file's `parallel` section in one read-change-write that no other write of the file
 * in this process interleaves with, through a temporary file and a rename. `change` gets what the
 * section holds and answers its new content; every other key of the file goes back as it was.
 */
function updateSettings(file: string, change: (current: StoredSettings) => PiWaggleSettingsFields) {
  return updatePiWaggleSettingsFields(file, (topLevel) => ({
    ...topLevel,
    [PARALLEL_KEY]: change(parallelSettings(file, topLevel)),
  }))
}

/**
 * The section's fields with its `lineups` replaced by `entries` and, with `hide`, a record of that
 * Lineup added to `removedLineups`.
 */
function withEntries(
  settings: StoredSettings,
  file: string,
  entries: readonly StoredEntry[],
  hide?: Lineup,
) {
  if (LINEUPS_KEY in settings.fields && !Array.isArray(settings.fields[LINEUPS_KEY])) {
    throw new Error(`${file}: "${LINEUPS_KEY}" is not a list, so it was left as it is.`)
  }
  return {
    ...(hide === undefined
      ? settings.fields
      : withRemoved(settings.fields, REMOVED_KEY, hide, `${file}: "${PARALLEL_KEY}"`)),
    [LINEUPS_KEY]: entries.map((entry) => entry.lineup ?? entry.raw),
  }
}

async function listLineups(projectPath?: string | null) {
  return visibleLineups(await readScopes(projectPath))
}

/**
 * Saves into the `.openwaggle/waggle.json` of the scope, the one Lineups file the app writes. A
 * Lineup that only a Pi or legacy file holds keeps its `createdAt`: it is taken from the Lineups
 * the scope lists, which is what the person edited.
 */
async function saveLineup(input: LineupInput, projectPath?: string | null) {
  const file = waggleFilesOf(projectPath).openwaggle
  const id = input.id ?? LineupId(globalThis.crypto.randomUUID())
  const listedCreatedAt = input.id
    ? (await listLineups(projectPath)).find((listed) => listed.id === id)?.createdAt
    : undefined
  const saved: Lineup[] = []
  await updateSettings(file, (current) => {
    const isExisting = (entry: StoredEntry) => entry.lineup?.id === id
    const existing = current.entries.find(isExisting)?.lineup ?? null
    const now = Date.now()
    const lineup: Lineup = {
      id,
      name: input.name.trim(),
      models: input.models,
      createdAt: listedCreatedAt ?? existing?.createdAt ?? now,
      updatedAt: now,
    }
    const savedEntry: StoredEntry = { lineup, raw: null }
    if (!existing && current.entries.length >= MAX_LINEUPS_PER_FILE) {
      throw new Error(`Delete a Lineup first: at most ${String(MAX_LINEUPS_PER_FILE)} are kept.`)
    }
    const entries = existing
      ? current.entries.map((entry) => (isExisting(entry) ? savedEntry : entry))
      : [...current.entries, savedEntry]
    saved.push(lineup)
    return withEntries(current, file, entries)
  })
  const [lineup] = saved
  if (!lineup) throw new Error('The Lineup was not saved.')
  return lineup
}

/**
 * The scope a delete acts in: the selected project's when its files list the Lineup, else the
 * user's. With a project selected the page lists the user's Lineups too, and a delete of one of
 * those must reach the user's files.
 */
async function deleteScope(id: LineupId, projectPath?: string | null) {
  if (!projectPath) return userWaggleFiles()
  const project = projectWaggleFiles(projectPath)
  return visibleLineups([await readScope(project)]).some((lineup) => lineup.id === id)
    ? project
    : userWaggleFiles()
}

/**
 * Deletes from the `.openwaggle/waggle.json` of the scope where the Lineup lives. A Lineup that the
 * scope's Pi or legacy file holds is not the app's to remove, so the file records its id and
 * `updatedAt` in `removedLineups` and the scope stops listing that Lineup. A Lineup of the same id
 * that is saved later in the Pi file has another `updatedAt` and shows. `pi` ignores the record.
 */
async function deleteLineup(id: LineupId, projectPath?: string | null) {
  const files = await deleteScope(id, projectPath)
  // The file the delete writes is read strictly, so one that cannot be read is not overwritten.
  const [scope, current] = await Promise.all([readScope(files), readSettings(files.openwaggle)])
  const lower = lowerLineups(scope).find((lineup) => lineup.id === id)
  const ownsId = (settings: StoredSettings) =>
    settings.entries.some((entry) => entry.lineup?.id === id)
  if (!lower && !ownsId(current)) return
  await updateSettings(files.openwaggle, (latest) =>
    withEntries(
      latest,
      files.openwaggle,
      latest.entries.filter((entry) => entry.lineup?.id !== id),
      lower,
    ),
  )
  await clearDefaultsNaming(id, projectPath)
}

/**
 * Takes the default away from every scope whose `.openwaggle/waggle.json` names `id`, once no
 * Lineup of that id is left to see, in the scope where the choice is stored: the user's and, with
 * a project, the project's. A choice kept after a delete would name nothing.
 */
async function clearDefaultsNaming(id: LineupId, projectPath?: string | null) {
  const scopes = await readScopes(projectPath)
  if (visibleLineups(scopes).some((lineup) => lineup.id === id)) return
  const files = [
    userWaggleFiles().openwaggle,
    ...(projectPath ? [projectWaggleFiles(projectPath).openwaggle] : []),
  ]
  await Promise.all(
    scopes.map(async (scope, index) => {
      const file = files[index]
      if (!file || readDefaultLineupId(scope.openwaggle.fields) !== id) return
      await updateSettings(file, (latest) =>
        readDefaultLineupId(latest.fields) === id
          ? { ...latest.fields, [DEFAULT_LINEUP_KEY]: undefined }
          : latest.fields,
      )
    }),
  )
}

/**
 * The page-wide defaults come from the user's files: OpenWaggle's, else Pi's, else the legacy
 * `parallel-waggle.json`'s, else the starting ones.
 */
async function getDefaults() {
  const user = userWaggleFiles()
  const reads: readonly [string, () => Promise<StoredSettings>][] = [
    [user.openwaggle, () => readTolerantly(user.openwaggle)],
    [user.pi, () => readTolerantly(user.pi)],
    [user.legacyParallel, () => readLegacyTolerantly(user.legacyParallel)],
  ]
  for (const [file, read] of reads) {
    const defaults = readDefaults(file, (await read()).fields)
    if (defaults) return defaults
  }
  return DEFAULT_PARALLEL_WAGGLE_DEFAULTS
}

function setDefaults(defaults: ParallelWaggleDefaults) {
  const file = userWaggleFiles().openwaggle
  return updateSettings(file, (current) => ({ ...current.fields, [DEFAULTS_KEY]: defaults })).then(
    () => defaults,
  )
}

/** The id a scope's files chose: `.openwaggle` before `.pi`. The legacy file never had one. */
function chosenIn(scope: ScopeSettings) {
  return (
    [scope.openwaggle, scope.pi]
      .map((layer) => readDefaultLineupId(layer.fields))
      .find((chosen) => chosen !== null) ?? null
  )
}

/**
 * The Lineup a run resolves to: the highest scope whose choice names a Lineup the scopes can see
 * (the project's before the user's). A choice that names none is passed over, so a project's
 * stale id does not shadow the person's own default.
 */
function resolveDefault(scopes: readonly ScopeSettings[]) {
  const visible = new Map(visibleLineups(scopes).map((lineup) => [lineup.id, lineup]))
  for (const scope of scopes.toReversed()) {
    const chosen = chosenIn(scope)
    const lineup = chosen === null ? undefined : visible.get(chosen)
    if (lineup) return lineup
  }
  return null
}

/**
 * The default Lineup a scope resolves to: the project's own choice (`.openwaggle` over `.pi`)
 * when it names a Lineup the scope can see, else the user's under the same rule.
 */
async function getDefaultLineup(projectPath?: string | null) {
  return resolveDefault(await readScopes(projectPath))
}

/**
 * Each scope's own choice, for the Waggle Mode page, and the Lineup a run resolves to. The
 * choices are the ids stored, whether or not they still name a listed Lineup; the page shows one
 * that names none as stale.
 */
async function getDefaultLineups(projectPath?: string | null) {
  const scopes = await readScopes(projectPath)
  const [user, project] = scopes
  const defaults: ParallelWaggleDefaultLineups = {
    effective: resolveDefault(scopes),
    ownId: user ? chosenIn(user) : null,
    projectId: project ? chosenIn(project) : null,
  }
  return defaults
}

/**
 * Makes `id` the default Lineup of the scope, in its `.openwaggle/waggle.json`, or, with `null`,
 * takes the scope's choice away (a project then follows the user's). Only a Lineup the scope's own
 * files list can be its default: the user's default is one of the user's, and the project's, which
 * its file shares with the team, one saved in the project, never a personal one.
 */
async function setDefaultLineup(id: LineupId | null, projectPath?: string | null) {
  if (id !== null) {
    const files = waggleFilesOf(projectPath)
    const own = visibleLineups([await readScope(files)])
    if (!own.some((lineup) => lineup.id === id)) {
      throw new Error('Choose a saved Lineup of this scope for the default.')
    }
  }
  // A null id clears the choice: the stored `undefined` is left out of the JSON.
  await updateSettings(waggleFilesOf(projectPath).openwaggle, (current) => ({
    ...current.fields,
    [DEFAULT_LINEUP_KEY]: id ?? undefined,
  }))
}

export const SettingsParallelWaggleRepositoryLive = Layer.succeed(
  ParallelWaggleSettingsRepository,
  ParallelWaggleSettingsRepository.of({
    listLineups: (projectPath) => Effect.promise(() => listLineups(projectPath)),
    saveLineup: (lineup, projectPath) => Effect.promise(() => saveLineup(lineup, projectPath)),
    deleteLineup: (id, projectPath) => Effect.promise(() => deleteLineup(id, projectPath)),
    getDefaults: () => Effect.promise(() => getDefaults()),
    setDefaults: (defaults) => Effect.promise(() => setDefaults(defaults)),
    getDefaultLineup: (projectPath) => Effect.promise(() => getDefaultLineup(projectPath)),
    getDefaultLineups: (projectPath) => Effect.promise(() => getDefaultLineups(projectPath)),
    setDefaultLineup: (id, projectPath) => Effect.promise(() => setDefaultLineup(id, projectPath)),
  }),
)
