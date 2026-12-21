/**
 * A fake npm registry, npm downloads API, GitHub API and list endpoint for the extension-list
 * job's tests, answering by URL with responses shaped like the ones recorded from the real
 * services in December 2026 (`@openwaggle/extension-sdk@0.3.3` and a topic search).
 */
import type { ListJobOptions } from '../extensions-list/job'
import { attestations, integrityOf, manifest, tarball } from './extensions-list-fixtures'

export const NOW = Date.parse('2026-12-21T09:00:00.000Z')
export const LIST_URL = 'https://openwaggle.ai/api/v1/extensions'
export const NPM_SEARCH =
  'https://registry.npmjs.org/-/v1/search?text=keywords%3Aopenwaggle-extension&size=250'
export const GITHUB_SEARCH =
  'https://api.github.com/search/repositories?q=topic%3Aopenwaggle-extension&per_page=100'

type Responder = (init: RequestInit) => Response | Promise<Response>

export function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, ...init })
}

export function notFound() {
  return json({ error: 'Not found' }, { status: 404 })
}

/** The web the job sees: a responder per URL; any other URL fails the test. */
export class FakeWeb {
  readonly routes = new Map<string, Responder>()
  readonly requests: { url: string; init: RequestInit }[] = []
  readonly lines: string[] = []

  on(url: string, respond: Responder) {
    this.routes.set(url, respond)
    return this
  }

  readonly fetch = async (url: string, init: RequestInit) => {
    this.requests.push({ url, init })
    const respond = this.routes.get(url)
    if (respond === undefined) throw new Error(`unexpected request to ${url}`)
    return respond(init)
  }

  options(env: ListJobOptions['env'] = { GITHUB_TOKEN: 'workflow-token' }) {
    const options: ListJobOptions = {
      fetch: this.fetch,
      env,
      log: (line) => {
        this.lines.push(line)
      },
      now: () => NOW,
    }
    return options
  }
}

export interface NpmPackageFixture {
  readonly name: string
  readonly version?: string
  /** The manifest object, its raw text, or `null` for a tarball without one. */
  readonly manifest?: unknown
  readonly repository?: unknown
  readonly keywords?: readonly string[]
  readonly description?: string
  readonly publisher?: string
  readonly trustedPublisher?: boolean
  readonly created?: string
  readonly published?: string
  /** The repository its provenance names; none without. */
  readonly provenance?: string
  readonly downloads?: number | null
}

const REGISTRY = 'https://registry.npmjs.org'

/** Serves an npm package: its packument, tarball, downloads and, with provenance, attestations. */
export function servePackage(web: FakeWeb, fixture: NpmPackageFixture) {
  const { name, version = '1.2.0' } = fixture
  const manifestText =
    typeof fixture.manifest === 'string'
      ? fixture.manifest
      : JSON.stringify(fixture.manifest ?? manifest(name.replace(/^@[^/]+\//u, '')))
  const files: Record<string, string> = {
    'package/package.json': JSON.stringify({ name, version }),
  }
  if (fixture.manifest !== null) files['package/openwaggle.extension.json'] = manifestText
  const bytes = tarball(files)
  const encoded = name.replace('/', '%2f')
  const tarballUrl = `${REGISTRY}/${name}/-/${name.split('/').pop() ?? name}-${version}.tgz`
  const attestationsUrl = `${REGISTRY}/-/npm/v1/attestations/${encoded}@${version}`
  const document = {
    name,
    version,
    keywords: fixture.keywords ?? ['openwaggle', 'openwaggle-extension'],
    ...(fixture.description === undefined ? {} : { description: fixture.description }),
    ...('repository' in fixture
      ? { repository: fixture.repository }
      : { repository: { type: 'git', url: `git+https://github.com/someone/${encoded}.git` } }),
    _npmUser:
      fixture.trustedPublisher === true
        ? {
            name: 'GitHub Actions',
            email: 'npm-oidc-no-reply@github.com',
            trustedPublisher: { id: 'github', oidcConfigId: 'x' },
          }
        : { name: fixture.publisher ?? 'someone', email: 'someone@example.com' },
    dist: {
      tarball: tarballUrl,
      integrity: integrityOf(bytes),
      ...(fixture.provenance === undefined
        ? {}
        : {
            attestations: {
              url: attestationsUrl,
              provenance: { predicateType: 'https://slsa.dev/provenance/v1' },
            },
          }),
    },
  }
  const created = fixture.created ?? '2026-06-01T10:00:00.000Z'
  web.on(`${REGISTRY}/${encoded}`, () =>
    json({
      _id: name,
      name,
      'dist-tags': { latest: version },
      versions: { '0.1.0': { name, version: '0.1.0' }, [version]: document },
      time: {
        created,
        modified: '2026-12-20T00:00:00.000Z',
        '0.1.0': created,
        [version]: fixture.published ?? '2026-12-01T10:00:00.000Z',
      },
      maintainers: [{ name: fixture.publisher ?? 'someone', email: 'someone@example.com' }],
    }),
  )
  web.on(tarballUrl, () => new Response(bytes))
  web.on(`https://api.npmjs.org/downloads/point/last-month/${name}`, () =>
    fixture.downloads === null
      ? json({ error: `package ${name} not found` }, { status: 404 })
      : json({
          downloads: fixture.downloads ?? 42,
          start: '2026-11-21',
          end: '2026-12-20',
          package: name,
        }),
  )
  if (fixture.provenance !== undefined) {
    web.on(attestationsUrl, () =>
      json(attestations(name, version, bytes, fixture.provenance ?? '')),
    )
  }
  return { tarballUrl, bytes }
}

export interface GitHubRepositoryFixture {
  readonly owner: string
  readonly name: string
  readonly manifest?: unknown
  readonly stars?: number
  readonly description?: string | null
}

/** A repository as GitHub's search and `GET /repos/<owner>/<name>` return it. */
export function repositoryItem(fixture: GitHubRepositoryFixture) {
  const fullName = `${fixture.owner}/${fixture.name}`
  return {
    id: 1,
    full_name: fullName,
    name: fixture.name,
    owner: { login: fixture.owner, type: 'User' },
    html_url: `https://github.com/${fullName}`,
    clone_url: `https://github.com/${fullName}.git`,
    description: fixture.description ?? null,
    stargazers_count: fixture.stars ?? 7,
    pushed_at: '2026-12-19T08:00:00Z',
    created_at: '2026-03-02T12:00:00Z',
    updated_at: '2026-12-19T08:00:00Z',
    default_branch: 'main',
    fork: false,
    archived: false,
    private: false,
    visibility: 'public',
  }
}

/** A repository found by its topic; serves its manifest unless it is `null`. */
export function serveRepository(web: FakeWeb, fixture: GitHubRepositoryFixture) {
  const item = repositoryItem(fixture)
  const fullName = item.full_name
  const contents = `https://api.github.com/repos/${fullName}/contents/openwaggle.extension.json?ref=main`
  web.on(contents, () =>
    fixture.manifest === null
      ? notFound()
      : new Response(
          typeof fixture.manifest === 'string'
            ? fixture.manifest
            : JSON.stringify(fixture.manifest ?? manifest(fixture.name)),
        ),
  )
  return item
}

/** One npm search page from `from`, of a search that found `total` packages. */
export function serveNpmSearchPage(
  web: FakeWeb,
  from: number,
  names: readonly string[],
  total: number,
) {
  const objects = names.map((name) => ({
    package: { name, version: '1.2.0', keywords: ['openwaggle-extension'] },
    score: { final: 1 },
  }))
  web.on(`${NPM_SEARCH}&from=${String(from)}`, () =>
    json({ objects, total, time: '2026-12-21T09:00:00.000Z' }),
  )
}

/** An npm search that fits in one page. */
export function serveNpmSearch(web: FakeWeb, names: readonly string[]) {
  serveNpmSearchPage(web, 0, names, names.length)
}

/** GitHub search pages linked by `Link: rel="next"`. */
export function serveGitHubSearch(web: FakeWeb, pages: readonly (readonly unknown[])[]) {
  pages.forEach((items, index) => {
    const url = index === 0 ? GITHUB_SEARCH : `${GITHUB_SEARCH}&page=${String(index + 1)}`
    const next = index + 1 < pages.length ? `${GITHUB_SEARCH}&page=${String(index + 2)}` : undefined
    web.on(url, () =>
      json(
        { total_count: pages.flat().length, incomplete_results: false, items },
        next === undefined ? {} : { headers: { Link: `<${next}>; rel="next"` } },
      ),
    )
  })
}

/** The endpoint, answering GET with `published` (or 404) and recording each PUT. */
export function serveEndpoint(
  web: FakeWeb,
  published?: unknown,
  put: Responder = () => json({ stored: 0 }),
) {
  web.on(LIST_URL, (init) => {
    if (init.method === 'PUT') return put(init)
    return published === undefined
      ? json({ error: 'no extension list is published' }, { status: 404 })
      : json(published)
  })
}
