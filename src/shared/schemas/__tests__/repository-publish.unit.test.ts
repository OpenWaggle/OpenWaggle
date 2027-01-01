import { SchemaParse } from '@shared/schema'
import { repositoryPublishHostOperationSchema } from '@shared/schemas/repository-publish'
import { describe, expect, it } from 'vitest'

const REQUEST = {
  projectPath: '/work/widgets',
  provider: 'github',
  host: 'github.com',
  owner: 'mona',
  ownerKind: 'personal',
  name: 'widgets',
  visibility: 'private',
}
const EXPECTED = { remoteName: 'origin', branch: 'main', owner: 'mona', upstream: null }

describe('repositoryPublishHostOperationSchema', () => {
  const decode = SchemaParse.decodeUnknownSync(repositoryPublishHostOperationSchema)

  it('decodes a confirm that carries what prepare showed', () => {
    expect(decode({ action: 'confirm', request: REQUEST, expected: EXPECTED })).toMatchObject({
      action: 'confirm',
      expected: EXPECTED,
    })
  })

  it('refuses a confirm without expected', () => {
    expect(() => decode({ action: 'confirm', request: REQUEST })).toThrow()
  })

  it('refuses a confirm whose expected misses a field', () => {
    const { upstream: _upstream, ...partial } = EXPECTED
    expect(() => decode({ action: 'confirm', request: REQUEST, expected: partial })).toThrow()
  })

  it('decodes a prepare with no expected', () => {
    expect(decode({ action: 'prepare', request: REQUEST })).toMatchObject({ action: 'prepare' })
  })
})
