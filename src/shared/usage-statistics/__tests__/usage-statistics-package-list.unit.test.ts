import { describe, expect, it } from 'vitest'
import { usageStatisticsFieldError } from '../validation'

describe('package-list fields', () => {
  const spec = { kind: 'package-list' } as const

  it.each([
    ['d3'],
    ['d3@7.9.0'],
    ['chart.js@4.4.1'],
    ['scope/name@1.2'],
    ['pkg@1.0.0-beta.1'],
    ['lucide-static@0'],
  ])('accepts %s', (item) => {
    expect(usageStatisticsFieldError(spec, [item])).toBeUndefined()
  })

  it.each([
    ['https://cdn.example.com/x.js'],
    ['../secret'],
    ['@scope/name@1.0.0'],
    ['Has Space'],
    ['UPPER@1.0.0'],
    ['d3@^7.0.0'],
    ['d3@latest'],
    ['a/b/c'],
    [`${'a'.repeat(65)}@1.0.0`],
    ['pkg@1.0.0;drop'],
  ])('rejects %s', (item) => {
    expect(usageStatisticsFieldError(spec, [item])).toBeDefined()
  })

  it('rejects a repeated item, a long list and a non-list', () => {
    expect(usageStatisticsFieldError(spec, ['d3', 'd3'])).toBeDefined()
    expect(
      usageStatisticsFieldError(
        spec,
        Array.from({ length: 33 }, (_, index) => `p${String(index)}`),
      ),
    ).toBeDefined()
    expect(usageStatisticsFieldError(spec, 'd3')).toBeDefined()
  })
})
