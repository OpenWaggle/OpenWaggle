import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import { describe, expect, it } from 'vitest'
import * as SchemaParse from '../internal/schema-decode.js'
import { ParseError } from '../internal/schema-decode.js'
import { unknownField, withExcessPropertiesRefused } from '../internal/schema-fields.js'
import { formatIssues } from '../internal/schema-issues.js'

const point = Schema.Struct({ x: Schema.Number })

function issuesOf<A>(result: Result.Result<A, ParseError>) {
  return Result.isFailure(result) ? formatIssues(result.failure.issue) : []
}

describe('decoding as Effect 3 did', () => {
  it('fails with a ParseError that prints the issue tree and names the refused value', () => {
    const result = SchemaParse.decodeUnknownResult(point)({ x: 'a' })
    expect(Result.isFailure(result) && result.failure).toBeInstanceOf(ParseError)
    expect(Result.isFailure(result) && result.failure.message).toBe(
      '{ readonly x: number }\n└─ ["x"]\n   └─ Expected number, actual "a"',
    )
    expect(() => SchemaParse.decodeUnknownSync(point)(null)).toThrow(ParseError)
  })

  it('fails the Effect decoder with the same ParseError', async () => {
    const exit = await Effect.runPromiseExit(SchemaParse.decodeUnknownEffect(point)({}))
    expect(Exit.isFailure(exit) && Exit.findErrorOption(exit)).toMatchObject({
      value: expect.any(ParseError),
    })
  })

  it('rethrows what a getter threw while the value was read', () => {
    const unreadable = Object.defineProperty({}, 'x', {
      enumerable: true,
      get() {
        throw new Error('x is unreadable')
      },
    })
    expect(() => SchemaParse.decodeUnknownResult(point)(unreadable)).toThrow('x is unreadable')
  })
})

describe('an unknown field', () => {
  it('reads a missing key as undefined', () => {
    const message = Schema.Struct({ type: Schema.String, value: unknownField })
    expect(SchemaParse.decodeUnknownSync(message)({ type: 'set' })).toEqual({
      type: 'set',
      value: undefined,
    })
  })
})

describe('a schema that refuses excess properties', () => {
  const tokens = withExcessPropertiesRefused(
    Schema.Struct({ size: Schema.Number, nested: Schema.Struct({ gap: Schema.Number }) }),
  )

  it('decodes a value with only the declared keys', () => {
    const value = { size: 1, nested: { gap: 2 } }
    expect(SchemaParse.decodeUnknownSync(tokens)(value)).toEqual(value)
  })

  it('refuses an undeclared key at any depth, at its path', () => {
    const result = SchemaParse.decodeUnknownResult(tokens)({
      size: 1,
      extra: true,
      nested: { gap: 2, more: 1 },
    })
    expect(issuesOf(result).map((issue) => [issue._tag, issue.path.join('.')])).toEqual([
      ['Unexpected', 'extra'],
    ])
  })

  it('still reports a wrong type where the schema does', () => {
    const result = SchemaParse.decodeUnknownResult(tokens)({ size: 'big', nested: { gap: 2 } })
    expect(issuesOf(result).map((issue) => issue.path.join('.'))).toEqual(['size'])
  })
})
