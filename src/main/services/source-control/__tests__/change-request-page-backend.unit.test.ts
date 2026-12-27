import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import { projectPathOf } from '../change-request-page-backend'

const SOURCE: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.example.test',
  owner: 'Acme',
  repository: 'App',
}

describe('projectPathOf', () => {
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
})
