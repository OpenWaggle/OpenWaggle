/**
 * npm's side of the list: packages with the `openwaggle-extension` keyword, each one's manifest
 * from its published tarball, its downloads over the last 30 days, and its provenance.
 */
import { createHash } from 'node:crypto'
import { isMatching, P } from '@diegogbrisa/ts-match'
import {
  type ExtensionDirectoryLabel,
  EXTENSIONS_DIRECTORY_LISTING_TAG,
} from '../../src/shared/extensions-directory/contract'
import {
  directoryEntry,
  isoInstant,
  type ListedCandidate,
  listedManifest,
  MANIFEST_FILE,
  MAX_MANIFEST_BYTES,
} from './entry'
import { githubStars } from './github'
import { type ListJobOptions, readBytes, readJson, SkippedCandidate } from './job'
import { provenanceRepository } from './provenance'
import { packageRepository, type RepositoryAddress, sameRepository } from './repository'
import { readPackageFile } from './tarball'

const NPM_REGISTRY = 'https://registry.npmjs.org'
const NPM_DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-month'
const SEARCH_PAGE_SIZE = 250
const MAX_SEARCH_PAGES = 20
const MAX_SEARCH_PAGE_BYTES = 16 * 1024 * 1024
const MAX_PACKUMENT_BYTES = 64 * 1024 * 1024
const MAX_TARBALL_BYTES = 32 * 1024 * 1024
const MAX_DOWNLOADS_BYTES = 64 * 1024
/** The scope of OpenWaggle's own packages, labelled By OpenWaggle: only OpenWaggle publishes to it. */
const OPENWAGGLE_SCOPE = '@openwaggle/'

const SHA512_INTEGRITY = /^sha512-(?<digest>[A-Za-z0-9+/=]+)$/u

const isSearchPage = isMatching({
  objects: P.array({ package: { name: P.string } }),
  total: P.number,
})
const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null
const isPackument = isMatching({
  'dist-tags': { latest: P.string },
  versions: P.when(isObject),
  time: P.when(isObject),
})
const isVersion = isMatching({
  version: P.string,
  dist: { tarball: P.string, integrity: P.optional(P.string) },
})
const hasKeywords = isMatching({ keywords: P.array(P.string) })
const hasDescription = isMatching({ description: P.string })
const hasAttestations = isMatching({ dist: { attestations: { url: P.string } } })
const hasPublisher = isMatching({ _npmUser: { name: P.string } })
const isTrustedPublisher = isMatching({ _npmUser: { trustedPublisher: P.when(isObject) } })
const hasMaintainer = isMatching({ maintainers: P.nonEmptyArray({ name: P.string }) })
const isDownloads = isMatching({ downloads: P.number })

/**
 * Every package name npm's search returns for the keyword. A failed page fails the run, and so
 * does a search that returns fewer packages than the total it reports: a list built from part of
 * the results would drop every extension in the rest.
 */
export async function searchNpmPackages(options: ListJobOptions) {
  const names = new Set<string>()
  const text = encodeURIComponent(`keywords:${EXTENSIONS_DIRECTORY_LISTING_TAG}`)
  let total = 0
  for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
    const from = page * SEARCH_PAGE_SIZE
    const url = `${NPM_REGISTRY}/-/v1/search?text=${text}&size=${String(SEARCH_PAGE_SIZE)}&from=${String(from)}`
    const read = await readJson(options, url, {}, MAX_SEARCH_PAGE_BYTES)
    if (!read.found || !isSearchPage(read.body)) {
      throw new Error('npm search answered an unexpected shape.')
    }
    total = Math.max(total, read.body.total)
    for (const result of read.body.objects) names.add(result.package.name)
    if (read.body.objects.length === 0 || from + SEARCH_PAGE_SIZE >= read.body.total) break
  }
  if (names.size < total) {
    throw new Error(
      `npm search returned ${String(names.size)} of the ${String(total)} packages it found.`,
    )
  }
  return [...names]
}

function registryUrl(name: string) {
  return `${NPM_REGISTRY}/${name.replace('/', '%2f')}`
}

function timeOf(time: object, key: string) {
  const value: unknown = Reflect.get(time, key)
  return typeof value === 'string' ? value : undefined
}

/** The latest version's document and the package's times, or a skip. */
async function latestVersion(options: ListJobOptions, name: string) {
  const read = await readJson(options, registryUrl(name), {}, MAX_PACKUMENT_BYTES)
  if (!read.found) throw new SkippedCandidate('is not on npm')
  if (!isPackument(read.body)) throw new SkippedCandidate('has no latest version on npm')
  const packument = read.body
  const latest = packument['dist-tags'].latest
  const version: unknown = Reflect.get(packument.versions, latest)
  if (!isVersion(version)) throw new SkippedCandidate(`has no document for version ${latest}`)
  return { packument, version, time: packument.time }
}

/** Last month's downloads; a package too new for the downloads API has none yet. */
async function monthlyDownloads(options: ListJobOptions, name: string) {
  const read = await readJson(options, `${NPM_DOWNLOADS}/${name}`, {}, MAX_DOWNLOADS_BYTES)
  if (!read.found) return 0
  if (!isDownloads(read.body)) {
    throw new Error(`npm downloads of ${name} answered an unexpected shape`)
  }
  return read.body.downloads
}

/** Whether `bytes` are what `integrity` (`sha512-<base64>`) names; true when it names none. */
function matchesIntegrity(bytes: Uint8Array, integrity: string | undefined) {
  const expected = SHA512_INTEGRITY.exec(integrity ?? '')?.groups?.digest
  return expected === undefined || createHash('sha512').update(bytes).digest('base64') === expected
}

/** The manifest in the version's tarball, which must be the one the registry lists. */
async function tarballManifest(
  options: ListJobOptions,
  tarball: string,
  integrity: string | undefined,
) {
  if (!tarball.startsWith('https://')) throw new SkippedCandidate('has a tarball not on https')
  const read = await readBytes(options, tarball, {}, MAX_TARBALL_BYTES)
  if (!read.found) throw new SkippedCandidate('has no published tarball')
  if (!matchesIntegrity(read.bytes, integrity)) {
    throw new Error(`the tarball of ${tarball} does not match its integrity`)
  }
  let text: string | undefined
  try {
    text = readPackageFile(read.bytes, MANIFEST_FILE, MAX_MANIFEST_BYTES)
  } catch (error) {
    throw new SkippedCandidate(error instanceof Error ? error.message : String(error))
  }
  if (text === undefined) throw new SkippedCandidate(`has no ${MANIFEST_FILE} in its tarball`)
  return listedManifest(text)
}

/**
 * The facts a label states: By OpenWaggle for any `@openwaggle/` package, with or without
 * provenance, since only OpenWaggle can publish to the scope (decision Q43); Verified publisher
 * for another package whose provenance names the public repository it lists. A `repository` in
 * package.json grants nothing by itself: anyone can write OpenWaggle's address there.
 */
export function npmLabel(
  name: string,
  provenance: string | undefined,
  repository: RepositoryAddress,
  repositoryIsPublic: boolean,
) {
  const none: ExtensionDirectoryLabel | null = null
  if (name.startsWith(OPENWAGGLE_SCOPE)) return 'by-openwaggle'
  if (provenance === undefined) return none
  if (repositoryIsPublic && sameRepository(provenance, repository.root)) return 'verified-publisher'
  return none
}

/** The npm publisher; for a trusted publisher (a CI workflow), the repository owner instead. */
function npmAuthor(packument: unknown, version: unknown, provenance: string | undefined) {
  if (!isTrustedPublisher(version) && hasPublisher(version)) return version._npmUser.name
  const owner = provenance === undefined ? undefined : new URL(provenance).pathname.split('/')[1]
  if (owner !== undefined && owner !== '') return owner
  if (hasMaintainer(packument)) return packument.maintainers[0].name
  if (hasPublisher(version)) return version._npmUser.name
  throw new SkippedCandidate('has no publisher')
}

/** The candidate of an npm package with the keyword, installed from npm. */
export async function readNpmCandidate(
  options: ListJobOptions,
  name: string,
  knownStars: ReadonlyMap<string, number>,
) {
  const { packument, version, time } = await latestVersion(options, name)
  // The guards below read optional fields of the same document, so they start from `unknown`.
  const document: unknown = version
  const keywords = hasKeywords(document) ? document.keywords : []
  if (!keywords.includes(EXTENSIONS_DIRECTORY_LISTING_TAG)) {
    throw new SkippedCandidate(`does not have the ${EXTENSIONS_DIRECTORY_LISTING_TAG} keyword`)
  }
  const repository = packageRepository(
    Reflect.get(version, 'repository') ?? Reflect.get(packument, 'repository'),
  )
  if (repository === undefined) throw new SkippedCandidate('has no repository in package.json')
  const manifest = await tarballManifest(options, version.dist.tarball, version.dist.integrity)
  const subject = { name, version: version.version, integrity: version.dist.integrity }
  const [downloads, provenance, stars] = await Promise.all([
    monthlyDownloads(options, name),
    hasAttestations(document) ? provenanceRepository(options, subject) : undefined,
    repository.github === undefined ? null : githubStars(options, repository.github, knownStars),
  ])
  const repositoryIsPublic = repository.github === undefined || stars !== null
  const entry = directoryEntry(manifest, {
    author: npmAuthor(packument, document, provenance),
    fallbackDescription: hasDescription(document) ? document.description : null,
    version: version.version,
    source: { kind: 'npm', packageName: name },
    repository: repository.browsable,
    stars,
    monthlyDownloads: downloads,
    updatedAt: isoInstant(timeOf(time, version.version) ?? timeOf(time, 'modified'), 'publication'),
    publishedAt: isoInstant(timeOf(time, 'created'), 'first publication'),
    label: npmLabel(name, provenance, repository, repositoryIsPublic),
  })
  const candidate: ListedCandidate = { entry, repositoryRoot: repository.root }
  return candidate
}
