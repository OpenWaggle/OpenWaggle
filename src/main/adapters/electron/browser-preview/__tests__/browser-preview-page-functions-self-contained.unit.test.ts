import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'

/**
 * A page function runs from its own text in the page (`fn.toString()`), so anything it reaches
 * outside its body is missing there although it works in a test. Its module therefore imports
 * nothing and holds only types and exported functions, none of which uses another.
 */
const PAGE_FUNCTION_MODULES = [
  // Shared with the Session Host's headless browser (ADR 0091).
  '../../browser-preview/browser-preview-automation-page-functions.ts',
  'browser-preview-playwright-page-functions.ts',
  'browser-preview-element-picker-page-functions.ts',
]

const TYPE_ONLY_STATEMENTS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSModuleDeclaration',
])

function moduleStatements(file: string) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const { program, errors } = parseSync(file, source)
  expect(errors).toEqual([])
  return program.body.map((statement) => {
    const declared = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    return {
      kind: declared?.type ?? statement.type,
      functionName: declared?.type === 'FunctionDeclaration' ? (declared.id?.name ?? null) : null,
      text: source.slice(statement.start, statement.end),
    }
  })
}

describe.each(PAGE_FUNCTION_MODULES)('page function module %s', (file) => {
  const statements = moduleStatements(file)

  it('holds only types and exported functions', () => {
    expect(
      statements
        .map(({ kind }) => kind)
        .filter((kind) => kind !== 'FunctionDeclaration' && !TYPE_ONLY_STATEMENTS.has(kind)),
    ).toEqual([])
  })

  it('has functions that use none of the others', () => {
    const functions = statements.flatMap(({ functionName, text }) =>
      functionName === null ? [] : [{ name: functionName, text }],
    )

    const crossReferences = functions.flatMap((caller) =>
      functions
        .filter(
          (callee) =>
            callee.name !== caller.name &&
            new RegExp(`\\b${callee.name}\\b`, 'u').test(caller.text),
        )
        .map((callee) => `${caller.name} -> ${callee.name}`),
    )
    expect(functions.length).toBeGreaterThan(0)
    expect(crossReferences).toEqual([])
  })
})
