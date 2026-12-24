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
  const state = { hold: false }
  const instance = createProjectCatalogue({
    paths: async () => paths,
    resolve: async (projectPath) => {
      resolved.push(projectPath)
      if (state.hold) await new Promise<void>((resolve) => waiting.push(resolve))
      const entry: ChangeRequestProjectRepository = {
        projectPath,
        repository: repository(projectPath.slice(1)),
      }
      return entry
    },
    now: () => clock.now,
    ttlMs: TTL_MS,
    concurrency: CONCURRENCY,
  })
  const release = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }
  return { instance, clock, resolved, state, release }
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
})
