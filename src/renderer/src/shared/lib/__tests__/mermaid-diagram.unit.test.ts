import { describe, expect, it } from 'vitest'
import { mermaidDrawPolicy } from '../mermaid-diagram'

describe('mermaid-diagram', () => {
  it.each([
    [6_000, 'auto'],
    [6_001, 'on-request'],
    [20_000, 'on-request'],
    [20_001, 'too-long'],
  ])('draws a %i-character source %s', (length, policy) => {
    expect(mermaidDrawPolicy(`flowchart TD\n${'A'.repeat(length - 'flowchart TD\n'.length)}`)).toBe(
      policy,
    )
  })
})
