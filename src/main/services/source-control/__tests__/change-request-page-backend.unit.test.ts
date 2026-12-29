import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import { matchProjectRepository, projectPathOf } from '../change-request-page-backend'

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'Acme',
  repository: 'App',
}

const GITHUB: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}

describe('projectPathOf and matchProjectRepository', () => {
  // change-request-page-backend.ts folded names for GitHub only.
  it('finds the project of a TanStack Source repository whatever the case of its names', () => {
    const projects = [{ projectPath: '/work/app', repository: SOURCE }]

    expect(projectPathOf(projects, { ...SOURCE, owner: 'acme', repository: 'app' })).toBe(
      '/work/app',
    )
  })

  it('keeps the case of a GitLab path', () => {
    const gitlab = { ...SOURCE, provider: 'gitlab' as const }
    const projects = [{ projectPath: '/work/app', repository: gitlab }]

    expect(projectPathOf(projects, { ...gitlab, owner: 'acme' })).toBeNull()
  })

  // Regression guard (#702): a checkout whose origin is TanStack Source and whose second remote
  // (`github`) points at GitHub must match the GitHub request and report remoteName 'github'.
  it('matches a non-origin remote and reports its remote name', () => {
    const projects = [
      { projectPath: '/work/app', repository: SOURCE, remoteName: 'origin' },
      { projectPath: '/work/app', repository: GITHUB, remoteName: 'github' },
    ]

    expect(matchProjectRepository(projects, GITHUB)).toEqual({
      projectPath: '/work/app',
      remoteName: 'github',
      isOrigin: false,
    })
    expect(matchProjectRepository(projects, SOURCE)).toEqual({
      projectPath: '/work/app',
      remoteName: 'origin',
      isOrigin: true,
    })
  })

  it('prefers a project whose origin matches over a more recent non-origin match', () => {
    const projects = [
      { projectPath: '/work/recent', repository: SOURCE, remoteName: 'origin' },
      { projectPath: '/work/recent', repository: GITHUB, remoteName: 'github' },
      { projectPath: '/work/older', repository: GITHUB, remoteName: 'origin' },
    ]

    expect(matchProjectRepository(projects, GITHUB)).toEqual({
      projectPath: '/work/older',
      remoteName: 'origin',
      isOrigin: true,
    })
  })

  it('keeps recency order when multiple projects match only via non-origin remotes', () => {
    const projects = [
      { projectPath: '/work/recent', repository: GITHUB, remoteName: 'github' },
      { projectPath: '/work/older', repository: GITHUB, remoteName: 'upstream' },
    ]

    expect(matchProjectRepository(projects, GITHUB)).toEqual({
      projectPath: '/work/recent',
      remoteName: 'github',
      isOrigin: false,
    })
  })
})
