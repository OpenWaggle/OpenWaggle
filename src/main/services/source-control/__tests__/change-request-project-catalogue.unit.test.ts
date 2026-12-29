import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import type { ChangeRequestProjectRepository } from '../change-request-page-backend'
import { createProjectCatalogue } from '../change-request-project-catalogue'

/*
 * The repositories of the person's projects (#743). change-request-page-live-backend.ts resolved
 * every project for each read, twice for a list and a figure at once, made a detail wait for all
 * of them, cold or stale, and never forgot a path that stopped being a project.
 */

const TTL_MS = 1000
const CONCURRENCY = 2

function repository(name: string) {
  const identity: SourceControlRepositoryIdentity = {
    provider: 'github',
    host: 'github.com',
    owner: 'acme',
    repository: name,
  }
  return identity
}

function catalogue(paths: string[]) {
  const clock = { now: 0 }
  const resolved: string[] = []
  const waiting: (() => void)[] = []
  const state = { hold: false, fail: false }
  const failures: string[] = []
  const instance = createProjectCatalogue({
    paths: async () => paths,
    resolve: async (projectPath) => {
      resolved.push(projectPath)
      if (state.hold) await new Promise<void>((resolve) => waiting.push(resolve))
      if (state.fail) throw new Error('git config is unreadable')
      const entry: ChangeRequestProjectRepository = {
        projectPath,
        repository: repository(projectPath.slice(1)),
      }
      return [entry]
    },
    staleReadFailed: (projectPath, cause) => failures.push(`${projectPath}: ${String(cause)}`),
    now: () => clock.now,
    ttlMs: TTL_MS,
    concurrency: CONCURRENCY,
  })
  const release = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }
  return { instance, clock, resolved, state, release, failures }
}

describe("the page's project catalogue", () => {
  it('resolves each project once for two reads at once', async () => {
    const { instance, resolved } = catalogue(['/a', '/b', '/c'])

    const [list, figure] = await Promise.all([instance.projects(), instance.projects()])

    expect(resolved).toEqual(['/a', '/b', '/c'])
    expect(list).toEqual(figure)
    expect(list.map((entry) => entry.projectPath)).toEqual(['/a', '/b', '/c'])
  })

  it('answers a detail from a stale catalogue at once, and reads it again behind it', async () => {
    const { instance, clock, resolved, state, release } = catalogue(['/a', '/b'])
    await instance.projects()
    clock.now = TTL_MS
    state.hold = true

    await expect(instance.projectOf(repository('b'))).resolves.toBe('/b')
    expect(resolved).toEqual(['/a', '/b', '/a', '/b'])
    release()
  })

  it('stops a cold detail read at the first project that holds the repository', async () => {
    const { instance, resolved } = catalogue(['/a', '/b', '/c', '/d', '/e'])

    await expect(instance.projectOf(repository('b'))).resolves.toBe('/b')
    expect(resolved).toEqual(['/a', '/b'])
  })

  it('forgets a path that is no longer a project', async () => {
    const paths = ['/a', '/b']
    const { instance, resolved } = catalogue(paths)
    await instance.projects()
    paths.splice(1, 1)
    await instance.projects()
    paths.push('/b')
    await instance.projects()

    expect(resolved).toEqual(['/a', '/b', '/b'])
  })

  // change-request-project-catalogue.ts read a stale project again with `void readAgain`, so a
  // read that threw was an unhandled rejection; then it tried again on every read and told each
  // joined reader's failure (#743 review 3a).
  it('keeps the stale answer when reading it again fails, says so once, and waits to retry', async () => {
    const { instance, clock, state, failures, resolved } = catalogue(['/a'])
    await instance.projects()
    clock.now = TTL_MS
    state.fail = true

    const [stale, joined] = await Promise.all([instance.projects(), instance.projects()])
    await new Promise((resolve) => setTimeout(resolve, 0))
    const soon = await instance.projects()
    clock.now = 2 * TTL_MS
    await instance.projects()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(stale.map((entry) => entry.projectPath)).toEqual(['/a'])
    expect([joined, soon]).toEqual([stale, stale])
    expect(resolved).toEqual(['/a', '/a', '/a'])
    expect(failures).toEqual([
      '/a: Error: git config is unreadable',
      '/a: Error: git config is unreadable',
    ])
  })

  // Regression guard (#702): a project whose origin is another host and whose second remote names
  // the request's repository is found, while an origin match still wins over an earlier secondary
  // match and recency wins when neither matches by origin.
  it('matches non-origin remotes, preferring an origin match and then recency', async () => {
    const sourceApp: SourceControlRepositoryIdentity = {
      provider: 'tanstack-source',
      host: 'source.tanstack.com',
      owner: 'acme',
      repository: 'app',
    }
    const githubApp = repository('app')
    const resolved: string[] = []
    const remotesByProject: Readonly<Record<string, readonly ChangeRequestProjectRepository[]>> = {
      '/recent-dual': [
        { projectPath: '/recent-dual', repository: sourceApp, remoteName: 'origin' },
        { projectPath: '/recent-dual', repository: githubApp, remoteName: 'github' },
      ],
      '/second-mirror': [
        { projectPath: '/second-mirror', repository: githubApp, remoteName: 'upstream' },
      ],
      '/origin-gh': [{ projectPath: '/origin-gh', repository: githubApp, remoteName: 'origin' }],
    }
    const makeCatalogue = (paths: readonly string[]) =>
      createProjectCatalogue({
        paths: async () => paths,
        resolve: async (projectPath) => {
          resolved.push(projectPath)
          return remotesByProject[projectPath] ?? []
        },
        staleReadFailed: () => undefined,
        now: () => 0,
        ttlMs: TTL_MS,
        concurrency: 1,
      })

    // Single project with origin=source and github=github matches both hosts.
    const single = makeCatalogue(['/recent-dual'])
    await expect(single.projectOf(githubApp)).resolves.toBe('/recent-dual')
    await expect(single.projectOf(sourceApp)).resolves.toBe('/recent-dual')

    // Origin match later in the list beats an earlier non-origin match (cold walk keeps scanning).
    resolved.length = 0
    const withOrigin = makeCatalogue(['/recent-dual', '/second-mirror', '/origin-gh'])
    await expect(withOrigin.projectOf(githubApp)).resolves.toBe('/origin-gh')
    expect(resolved).toEqual(['/recent-dual', '/second-mirror', '/origin-gh'])

    // When neither matches by origin, the more recently used project wins.
    const nonOriginOnly = makeCatalogue(['/recent-dual', '/second-mirror'])
    await expect(nonOriginOnly.projectOf(githubApp)).resolves.toBe('/recent-dual')
  })
})
