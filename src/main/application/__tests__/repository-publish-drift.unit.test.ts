import type { RepositoryOwner } from '@shared/types/repository-publish'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import {
  publishDrift,
  publishExpectation,
  type ValidatedPublishContext,
} from '../repository-publish-validation'

const OWNER: RepositoryOwner = { login: 'mona', label: 'mona', kind: 'personal' }

function context(overrides: Partial<ValidatedPublishContext> = {}) {
  return fromPartial<ValidatedPublishContext>({
    owner: OWNER,
    remoteName: 'origin',
    branch: 'main',
    upstream: null,
    ...overrides,
  })
}

describe('publishExpectation and publishDrift', () => {
  it('describes what the confirmation shows', () => {
    expect(publishExpectation(context({ upstream: 'origin/main' }))).toEqual({
      remoteName: 'origin',
      branch: 'main',
      owner: 'mona',
      upstream: 'origin/main',
    })
  })

  it('finds no drift when nothing changed', () => {
    expect(publishDrift(publishExpectation(context()), context())).toBeNull()
  })

  it.each([
    ['remote name', { remoteName: 'github' }],
    ['branch', { branch: 'feature' }],
    ['owner', { owner: { ...OWNER, login: 'someone-else' } }],
    ['upstream', { upstream: 'origin/main' }],
  ])('reports a changed %s', (_field, change) => {
    const shown = publishExpectation(context())

    expect(publishDrift(shown, context(change))).toMatch(/changed after you confirmed/u)
  })
})
