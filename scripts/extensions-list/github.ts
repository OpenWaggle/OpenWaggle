/**
 * GitHub's side of the list: repositories with the `openwaggle-extension` topic, the manifest on
 * each one's default branch (contents API), and the stars of a repository an npm package names.
 * Every request carries the workflow token, whose search allowance is 30 requests a minute.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { EXTENSIONS_DIRECTORY_LISTING_TAG } from '../../src/shared/extensions-directory/contract'
import {
  directoryEntry,
  isoInstant,
  type ListedCandidate,
  listedManifest,
  MANIFEST_FILE,
  MAX_MANIFEST_BYTES,
} from './entry'
import { configured, type ListJobOptions, readBytes, readJson, SkippedCandidate } from './job'
import { repositoryAddress } from './repository'

const GITHUB_API = 'https://api.github.com'
const SEARCH_PAGE_SIZE = 100
/** GitHub's search returns at most 1,000 results: ten pages of 100. */
const MAX_SEARCH_PAGES = 10
const MAX_SEARCH_PAGE_BYTES = 8 * 1024 * 1024
const MAX_REPOSITORY_BYTES = 1024 * 1024
const NEXT_PAGE_LINK = /<(?<url>[^>]+)>\s*;\s*rel="next"/u
/** The organisation whose repositories are labelled By OpenWaggle. */
export const OPENWAGGLE_ORGANISATION = 'openwaggle'

const REPOSITORY = {
  full_name: P.string,
  name: P.string,
  owner: { login: P.string },
  html_url: P.string,
  clone_url: P.string,
  description: P.union(P.string, P.null),
  stargazers_count: P.number,
  pushed_at: P.string,
  created_at: P.string,
  default_branch: P.string,
  private: P.boolean,
}
const isSearchPage = isMatching({ incomplete_results: P.boolean, items: P.array(REPOSITORY) })
const isRepository = isMatching(REPOSITORY)

/** The fields of a repository the job reads, from search or `GET /repos/<owner>/<name>`. */
export interface GitHubRepository {
  readonly full_name: string
  readonly name: string
  readonly owner: { readonly login: string }
  readonly html_url: string
  readonly clone_url: string
  readonly description: string | null
  readonly stargazers_count: number
  readonly pushed_at: string
  readonly created_at: string
  readonly default_branch: string
  readonly private: boolean
}

export function githubHeaders(options: ListJobOptions) {
  const token = configured(options.env.GITHUB_TOKEN)
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
  }
}

function nextPage(link: string | null) {
  for (const part of link?.split(',') ?? []) {
    const url = NEXT_PAGE_LINK.exec(part)?.groups?.url
    if (url !== undefined) return url
  }
  return undefined
}

/** Every public repository with the topic. A failed, incomplete or unexpected answer fails the run. */
export async function searchGitHubRepositories(options: ListJobOptions) {
  const query = encodeURIComponent(`topic:${EXTENSIONS_DIRECTORY_LISTING_TAG}`)
  const repositories: GitHubRepository[] = []
  let url: string | undefined =
    `${GITHUB_API}/search/repositories?q=${query}&per_page=${String(SEARCH_PAGE_SIZE)}`
  for (let page = 0; url !== undefined && page < MAX_SEARCH_PAGES; page += 1) {
    const read = await readJson(options, url, githubHeaders(options), MAX_SEARCH_PAGE_BYTES)
    if (!read.found || !isSearchPage(read.body)) {
      throw new Error('GitHub repository search answered an unexpected shape.')
    }
    if (read.body.incomplete_results) {
      // GitHub stopped searching early; a list built from it would drop what it did not reach.
      throw new Error('GitHub repository search returned incomplete results.')
    }
    repositories.push(...read.body.items.filter((repository) => !repository.private))
    url = nextPage(read.headers.get('Link'))
  }
  return repositories
}

/**
 * The stars of a public GitHub repository, from the search results when it is there, or `null`
 * when GitHub has no public repository of that name.
 */
export async function githubStars(
  options: ListJobOptions,
  github: { readonly owner: string; readonly name: string },
  known: ReadonlyMap<string, number>,
) {
  const fullName = `${github.owner}/${github.name}`
  const listed = known.get(fullName.toLowerCase())
  if (listed !== undefined) return listed
  const url = `${GITHUB_API}/repos/${encodeURIComponent(github.owner)}/${encodeURIComponent(github.name)}`
  const read = await readJson(options, url, githubHeaders(options), MAX_REPOSITORY_BYTES)
  if (!read.found) return null
  if (!isRepository(read.body) || read.body.private) return null
  return read.body.stargazers_count
}

/** The manifest on the repository's default branch. */
async function repositoryManifest(options: ListJobOptions, repository: GitHubRepository) {
  const url = `${GITHUB_API}/repos/${repository.full_name}/contents/${MANIFEST_FILE}?ref=${encodeURIComponent(repository.default_branch)}`
  const headers = { ...githubHeaders(options), Accept: 'application/vnd.github.raw+json' }
  const read = await readBytes(options, url, headers, MAX_MANIFEST_BYTES)
  if (!read.found) throw new SkippedCandidate(`has no ${MANIFEST_FILE} on its default branch`)
  return listedManifest(Buffer.from(read.bytes).toString('utf8'))
}

/** The candidate of a repository found by its topic, installed from its clone URL. */
export async function readGitHubCandidate(options: ListJobOptions, repository: GitHubRepository) {
  const address = repositoryAddress(repository.html_url)
  if (address?.github === undefined) {
    throw new SkippedCandidate(`has an unexpected address, ${repository.html_url}`)
  }
  const manifest = await repositoryManifest(options, repository)
  const owner = repository.owner.login
  const entry = directoryEntry(manifest, {
    author: owner,
    fallbackDescription: repository.description,
    version: manifest.version,
    source: { kind: 'git', url: repository.clone_url },
    repository: address.root,
    stars: repository.stargazers_count,
    monthlyDownloads: null,
    updatedAt: isoInstant(repository.pushed_at, 'push'),
    publishedAt: isoInstant(repository.created_at, 'creation'),
    label: owner.toLowerCase() === OPENWAGGLE_ORGANISATION ? 'by-openwaggle' : null,
  })
  const candidate: ListedCandidate = { entry, repositoryRoot: address.root }
  return candidate
}
