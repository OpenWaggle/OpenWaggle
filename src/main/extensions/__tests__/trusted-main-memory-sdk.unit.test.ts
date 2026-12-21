import type { MemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { describe, expect, it } from 'vitest'
import { memoryProviderDefinitionProblem } from '../trusted-main-memory-sdk'

const READ_ONLY: MemoryProviderDefinition = {
  id: 'vault',
  name: 'Vault',
  storageKind: 'local',
  scopes: ['personal', 'project'],
  readOnly: true,
  list: () => Promise.resolve({ notes: [] }),
  search: () => Promise.resolve({ results: [] }),
}

function problemOf(overrides: object) {
  return memoryProviderDefinitionProblem({ ...READ_ONLY, ...overrides })
}

describe('what registerProvider accepts (ADR 0097)', () => {
  it('accepts a read-only provider, with or without its optional fields', () => {
    expect(memoryProviderDefinitionProblem(READ_ONLY)).toBeNull()
    expect(problemOf({ description: 'My vault', settingsSectionId: 'vault-setup' })).toBeNull()
  })

  it.each([
    ['an id with a colon', { id: 'vault:main' }],
    ['an id with whitespace', { id: 'my vault' }],
    ['an id with capitals', { id: 'Vault' }],
    ['an id that starts with a dash', { id: '-vault' }],
    ['an unknown storageKind', { storageKind: 'remote' }],
    ['a missing storageKind', { storageKind: undefined }],
    ['no scopes', { scopes: [] }],
    ['scopes that are not an array', { scopes: 'personal' }],
    ['an unknown scope', { scopes: ['team'] }],
    ['the same scope twice', { scopes: ['personal', 'personal'] }],
    ['a readOnly that is not a boolean', { readOnly: 'yes' }],
    ['a name that is not a string', { name: 7 }],
    ['a settingsSectionId with whitespace', { settingsSectionId: 'my section' }],
  ])('throws for %s', (_case, overrides) => {
    expect(problemOf(overrides)).toMatch(/^Memory provider "[^"]*" (is invalid|needs)/u)
  })

  it('names the field that is wrong', () => {
    expect(problemOf({ id: 'vault:main' })).toContain('id')
    expect(problemOf({ scopes: [] })).toContain('scopes')
    expect(problemOf({ storageKind: 'remote' })).toContain('storageKind')
  })

  it('keeps the earlier checks for what is not a definition at all', () => {
    expect(memoryProviderDefinitionProblem(null)).toBe(
      'A Memory provider definition must be an object.',
    )
    expect(problemOf({ id: '  ' })).toBe('A Memory provider needs a non-empty string id.')
    expect(problemOf({ name: '' })).toBe('Memory provider "vault" needs a non-empty name.')
  })
})
