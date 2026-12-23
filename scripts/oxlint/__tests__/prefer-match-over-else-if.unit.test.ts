import { describe, expect, it } from 'vitest'
import openwagglePlugin from '../openwaggle-plugin.ts'
import { lintWithRule } from './lint-rule.ts'

const RULE_NAME = 'openwaggle/prefer-match-over-else-if'

function lint(code: string) {
  return lintWithRule(openwagglePlugin, RULE_NAME, code, 'src/example.ts')
}

describe('openwaggle/prefer-match-over-else-if', () => {
  it('reports else-if chains as match candidates', () => {
    const messages = lint('if (status === "ready") {} else if (status === "idle") {}\n')

    expect(messages).toHaveLength(1)
    expect(messages.at(0)?.message).toContain('Else-if chains are disallowed')
  })

  it('allows plain guard clauses and a single else', () => {
    const messages = lint(
      'if (!status) { throw new Error("missing") }\nif (status === "ready") {} else {}\n',
    )

    expect(messages).toHaveLength(0)
  })
})
