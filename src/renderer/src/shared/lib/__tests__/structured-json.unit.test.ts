import { describe, expect, it } from 'vitest'
import {
  formatCompactByteSize,
  parseStructuredJsonObjectOrArray,
  splitUserMessageJson,
  tryParseEmbeddedJson,
} from '../structured-json'

describe('structured-json helpers', () => {
  it('parses standalone small JSON objects as expanded in Source mode by default', () => {
    const result = splitUserMessageJson('{"status":429,"retryAfterMs":900000}')
    expect(result).not.toBeNull()
    expect(result?.preamble).toBe('')
    expect(result?.summary.isArray).toBe(false)
    expect(result?.summary.entryCount).toBe(2)
    expect(result?.summary.hasEmbeddedJson).toBe(false)
    expect(result?.summary.defaultExpanded).toBe(true)
    expect(result?.summary.defaultMode).toBe('source')
  })

  it('splits prose + trailing JSON and detects double-encoded embedded JSON', () => {
    const payload = {
      instructions: 'Read the issue and propose a plan.',
      repository: 'OpenWaggle/OpenWaggle',
      context: [['discussion', JSON.stringify({ number: 767, body: 'Line 1\nLine 2' })]],
    }
    const text = `Source task in a new worktree on the default branch.\n${JSON.stringify(payload)}`
    const result = splitUserMessageJson(text)

    expect(result).not.toBeNull()
    expect(result?.preamble).toBe('Source task in a new worktree on the default branch.')
    expect(result?.summary.hasEmbeddedJson).toBe(true)
    expect(result?.summary.defaultExpanded).toBe(false)
    expect(result?.summary.defaultMode).toBe('tree')
    expect(result?.summary.previewText).toContain('instructions: "Read the issue')
  })

  it('collapses large JSON without embedded JSON and opens in Tree mode by default', () => {
    const largeObj = Object.fromEntries(
      Array.from({ length: 15 }, (_, index) => [`key_${String(index)}`, index]),
    )
    const result = splitUserMessageJson(JSON.stringify(largeObj))

    expect(result).not.toBeNull()
    expect(result?.summary.prettyLineCount).toBeGreaterThan(12)
    expect(result?.summary.defaultExpanded).toBe(false)
    expect(result?.summary.defaultMode).toBe('tree')
  })

  it('ignores JSON primitives, plain prose, and JSON inside fenced code blocks', () => {
    expect(splitUserMessageJson('42')).toBeNull()
    expect(splitUserMessageJson('"hello"')).toBeNull()
    expect(splitUserMessageJson('Just a normal prompt')).toBeNull()
    expect(splitUserMessageJson('Look at this:\n```json\n{"a":1}\n```')).toBeNull()
  })

  it('unwraps embedded JSON strings only when they parse to objects or arrays', () => {
    expect(tryParseEmbeddedJson('{"nested":true}')).toEqual({ nested: true })
    expect(tryParseEmbeddedJson('[1,2,3]')).toEqual([1, 2, 3])
    expect(tryParseEmbeddedJson('123')).toBeNull()
    expect(tryParseEmbeddedJson('not json')).toBeNull()
    expect(parseStructuredJsonObjectOrArray('null')).toBeNull()
  })

  it('formats compact byte sizes cleanly', () => {
    expect(formatCompactByteSize(512)).toBe('512 B')
    expect(formatCompactByteSize(2048)).toBe('2.0 KB')
    expect(formatCompactByteSize(1024 * 1024 * 2)).toBe('2.0 MB')
  })
})
