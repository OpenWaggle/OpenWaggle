/**
 * Builds the extension list: every npm package with the keyword and every GitHub repository with
 * the topic that has a valid manifest and a repository, less the block list, one entry per
 * manifest id: the source the published list gave it while that is still a candidate, unless a
 * By OpenWaggle one claims it; for a new id By OpenWaggle first, then npm over git, then the oldest.
 *
 * A candidate whose author must fix something (no manifest, an invalid one, no repository) is
 * left out with a log line. One that could not be read this run (npm or GitHub failing, an answer
 * of an unexpected shape) keeps its entry from the list published before, with a warning, so an
 * outage never drops an extension from Browse. A failed or partial search fails the run: a list
 * built from part of the results would drop every extension in the rest. So does a published list
 * that cannot be read, and a list that loses more than a tenth of the published entries (and at
 * least three) the block list does not remove.
 */
import {
  type ExtensionDirectory,
  type ExtensionDirectoryEntry,
  EXTENSIONS_DIRECTORY_FORMAT_VERSION,
  EXTENSIONS_DIRECTORY_LIMITS,
  EXTENSIONS_DIRECTORY_URL,
} from '../../src/shared/extensions-directory/contract'
import {
  parseExtensionDirectory,
  validateExtensionDirectory,
} from '../../src/shared/extensions-directory/validation'
import { applyBlockList, type BlockedExtension, describeSource, isBlocked } from './block-list'
import type { ListedCandidate } from './entry'
import { type GitHubRepository, readGitHubCandidate, searchGitHubRepositories } from './github'
import {
  configured,
  type ListJobOptions,
  mapWithConcurrency,
  readBytes,
  SkippedCandidate,
} from './job'
import { readNpmCandidate, searchNpmPackages } from './npm'
import { repositoryAddress, sameRepository } from './repository'

/** Candidates read at once: a few, to stay well inside npm's and GitHub's rate limits. */
const CANDIDATE_CONCURRENCY = 4
/** The share of the published entries a run may drop without the block list saying why. */
const MAX_UNEXPLAINED_DROP_SHARE = 0.1
/** Fewer dropped entries than this never fail a run, so a small list can lose one or two. */
const MIN_UNEXPLAINED_DROP_TO_FAIL = 3

/** The endpoint the list is read from and published to. */
export function listUrl(options: ListJobOptions) {
  return configured(options.env.EXTENSIONS_LIST_URL) ?? EXTENSIONS_DIRECTORY_URL
}

function sourceKey(entry: ExtensionDirectoryEntry) {
  return entry.source.kind === 'npm' ? `npm:${entry.source.packageName}` : `git:${entry.source.url}`
}

/**
 * The entries of the list published before, by source; none before the first run (a 404). A list
 * that cannot be read fails the run, since without it nothing keeps a failing candidate's entry,
 * an id its source, or the drop check its count; `EXTENSIONS_LIST_ALLOW_DROP=1` runs without it.
 */
async function previousEntries(options: ListJobOptions) {
  const entries = new Map<string, ExtensionDirectoryEntry>()
  try {
    const read = await readBytes(
      options,
      listUrl(options),
      {},
      EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES,
    )
    if (!read.found) return entries
    const parsed = parseExtensionDirectory(Buffer.from(read.bytes).toString('utf8'))
    if (!parsed.ok) throw new Error(`${parsed.field} ${parsed.reason}`)
    for (const entry of parsed.value.entries) entries.set(sourceKey(entry), entry)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (configured(options.env.EXTENSIONS_LIST_ALLOW_DROP) !== '1') {
      throw new Error(`The published list could not be read (${reason}); publishing nothing.`, {
        cause: error,
      })
    }
    options.log(
      `::warning::The published list could not be read (${reason}); building without it (EXTENSIONS_LIST_ALLOW_DROP=1).`,
    )
  }
  return entries
}

interface CandidateRead {
  readonly label: string
  readonly key: string
  readonly read: () => Promise<ListedCandidate>
}

/** One candidate, or `undefined` when it is left out; see the file comment. */
async function settle(
  options: ListJobOptions,
  candidate: CandidateRead,
  previous: ReadonlyMap<string, ExtensionDirectoryEntry>,
) {
  try {
    return await candidate.read()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (error instanceof SkippedCandidate) {
      options.log(`Skipped ${candidate.label}: ${reason}.`)
      return undefined
    }
    const kept = previous.get(candidate.key)
    const root = kept === undefined ? undefined : repositoryAddress(kept.repository)?.root
    if (kept === undefined || root === undefined) {
      options.log(`::warning::Could not read ${candidate.label} (${reason}); left it out this run.`)
      return undefined
    }
    options.log(
      `::warning::Could not read ${candidate.label} (${reason}); kept its published entry.`,
    )
    const restored: ListedCandidate = { entry: kept, repositoryRoot: root }
    return restored
  }
}

/**
 * Which candidate keeps an id no published entry holds: a By OpenWaggle one, so a package that
 * claims OpenWaggle's id first cannot take its place; then npm over git; then the first
 * published; then the source, so a rerun picks the same one. Verified publisher does not rank: it
 * proves where a package was built, not that its author owns the id.
 */
function preferred(left: ListedCandidate, right: ListedCandidate) {
  const label =
    Number(left.entry.label !== 'by-openwaggle') - Number(right.entry.label !== 'by-openwaggle')
  if (label !== 0) return label
  const kind = Number(left.entry.source.kind === 'git') - Number(right.entry.source.kind === 'git')
  if (kind !== 0) return kind
  const age = Date.parse(left.entry.publishedAt) - Date.parse(right.entry.publishedAt)
  return age === 0 ? sourceKey(left.entry).localeCompare(sourceKey(right.entry)) : age
}

/** The repository root a git source clones, compared case-blind as {@link sameRepository} does. */
function cloneRoot(entry: ExtensionDirectoryEntry) {
  return entry.source.kind === 'git' ? repositoryAddress(entry.source.url)?.root : undefined
}

/** Whether `candidate` comes from the published entry's source: the same npm package or git repository. */
function fromPublishedSource(candidate: ListedCandidate, published: ExtensionDirectoryEntry) {
  const source = candidate.entry.source
  if (source.kind === 'npm') {
    return published.source.kind === 'npm' && published.source.packageName === source.packageName
  }
  const root = cloneRoot(candidate.entry)
  const publishedRoot = cloneRoot(published)
  return root !== undefined && publishedRoot !== undefined && sameRepository(root, publishedRoot)
}

/**
 * The candidate that keeps one id. The source the published list gave the id keeps it while it is
 * still a candidate, whatever its label, so nobody takes a listed id by publishing it with a label;
 * only a By OpenWaggle candidate displaces it. Otherwise {@link preferred} decides.
 */
function keeper(group: readonly ListedCandidate[], published: ExtensionDirectoryEntry | undefined) {
  const ranked = group.toSorted(preferred)
  const best = ranked[0]
  const incumbent =
    published === undefined
      ? undefined
      : ranked.find((candidate) => fromPublishedSource(candidate, published))
  if (incumbent === undefined) return best
  const displaced =
    best?.entry.label === 'by-openwaggle' && incumbent.entry.label !== 'by-openwaggle'
  return displaced ? best : incumbent
}

/**
 * One candidate per manifest id, the published list's source first (see {@link keeper}); every
 * other one is logged.
 */
export function oneEntryPerId(
  candidates: readonly ListedCandidate[],
  published: ReadonlyMap<string, ExtensionDirectoryEntry>,
  log: (line: string) => void,
) {
  const publishedById = new Map([...published.values()].map((entry) => [entry.id, entry]))
  const byId = new Map<string, ListedCandidate[]>()
  for (const candidate of candidates) {
    byId.set(candidate.entry.id, [...(byId.get(candidate.entry.id) ?? []), candidate])
  }
  return [...byId.entries()].flatMap(([id, group]) => {
    const kept = keeper(group, publishedById.get(id))
    if (kept === undefined) return []
    for (const other of group) {
      if (other === kept) continue
      log(
        `Listed ${kept.entry.id} once, from ${describeSource(kept)}; left out ${describeSource(other)}.`,
      )
    }
    return [kept]
  })
}

/** Entries the list format accepts; any other is logged and left out. */
function validEntries(
  candidates: readonly ListedCandidate[],
  options: ListJobOptions,
  generatedAt: string,
) {
  return candidates.flatMap(({ entry }) => {
    const checked = validateExtensionDirectory({
      formatVersion: EXTENSIONS_DIRECTORY_FORMAT_VERSION,
      generatedAt,
      entries: [entry],
    })
    if (checked.ok) return [entry]
    options.log(
      `Skipped ${entry.id}: its entry is invalid (${checked.field.replace('entries[0]', 'entry')} ${checked.reason}).`,
    )
    return []
  })
}

/**
 * Fails the run when the new list loses more than a tenth of the published entries, and at least
 * {@link MIN_UNEXPLAINED_DROP_TO_FAIL}, that the block list does not remove: a search or registry
 * that answers less than it should must not empty Browse. `EXTENSIONS_LIST_ALLOW_DROP=1` lets a
 * maintainer publish a drop that is real.
 */
function checkDrop(
  options: ListJobOptions,
  previous: ReadonlyMap<string, ExtensionDirectoryEntry>,
  entries: readonly ExtensionDirectoryEntry[],
  blockList: readonly BlockedExtension[],
) {
  const listed = new Set(entries.map((entry) => entry.id))
  const lost = [...previous.values()].filter((entry) => {
    if (listed.has(entry.id)) return false
    const root = repositoryAddress(entry.repository)?.root ?? ''
    return !isBlocked({ entry, repositoryRoot: root }, blockList)
  })
  if (
    lost.length < MIN_UNEXPLAINED_DROP_TO_FAIL ||
    lost.length <= previous.size * MAX_UNEXPLAINED_DROP_SHARE
  ) {
    return
  }
  const ids = lost.map((entry) => entry.id).join(', ')
  const summary = `The new list drops ${String(lost.length)} of the ${String(previous.size)} published extensions that the block list does not name (${ids})`
  if (configured(options.env.EXTENSIONS_LIST_ALLOW_DROP) === '1') {
    options.log(`::warning::${summary}; publishing anyway (EXTENSIONS_LIST_ALLOW_DROP=1).`)
    return
  }
  throw new Error(`${summary}; publishing nothing.`)
}

export interface ListBuildInput {
  readonly blockList: readonly BlockedExtension[]
}

/**
 * Builds and checks the list; throws when a search fails or is partial, when the list drops too
 * many published entries, or when the result is not a valid list.
 */
export async function buildExtensionList(options: ListJobOptions, input: ListBuildInput) {
  const previous = await previousEntries(options)
  const [packages, repositories] = await Promise.all([
    searchNpmPackages(options),
    searchGitHubRepositories(options),
  ])
  options.log(
    `Found ${String(packages.length)} npm packages and ${String(repositories.length)} GitHub repositories with the tag.`,
  )
  const knownStars = new Map(
    repositories.map((repository) => [
      repository.full_name.toLowerCase(),
      repository.stargazers_count,
    ]),
  )
  const reads: CandidateRead[] = [
    ...packages.map((name) => ({
      label: `npm package ${name}`,
      key: `npm:${name}`,
      read: () => readNpmCandidate(options, name, knownStars),
    })),
    ...repositories.map((repository: GitHubRepository) => ({
      label: `GitHub repository ${repository.full_name}`,
      key: `git:${repository.clone_url}`,
      read: () => readGitHubCandidate(options, repository),
    })),
  ]
  const settled = await mapWithConcurrency(reads, CANDIDATE_CONCURRENCY, (read) =>
    settle(options, read, previous),
  )
  const candidates = settled.filter((candidate) => candidate !== undefined)
  const allowed = applyBlockList(candidates, input.blockList, options.log)
  const generatedAt = new Date(options.now()).toISOString()
  const entries = validEntries(
    oneEntryPerId(allowed, previous, options.log),
    options,
    generatedAt,
  ).toSorted((left, right) => left.id.localeCompare(right.id))
  const checked = validateExtensionDirectory({
    formatVersion: EXTENSIONS_DIRECTORY_FORMAT_VERSION,
    generatedAt,
    entries,
  })
  if (!checked.ok) throw new Error(`The built list is invalid: ${checked.field} ${checked.reason}.`)
  checkDrop(options, previous, entries, input.blockList)
  const list: ExtensionDirectory = checked.value
  return list
}
