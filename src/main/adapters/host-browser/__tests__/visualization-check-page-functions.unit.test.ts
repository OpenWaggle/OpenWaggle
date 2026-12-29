import fs from 'node:fs'
import path from 'node:path'
import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'

/**
 * A page function runs from its own text in the page, so anything it reaches outside its body is
 * missing there although it works in a test. The module therefore imports nothing and holds only
 * types, a global augmentation and exported functions, none of which uses another.
 */
const FILE = 'visualization-check-page-functions.ts'
const TYPE_ONLY_STATEMENTS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSModuleDeclaration',
])

function moduleStatements() {
  const source = fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8')
  const { program, errors } = parseSync(FILE, source)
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

describe('the Visualization check page functions', () => {
  const statements = moduleStatements()

  it('hold only types and exported functions', () => {
    expect(
      statements
        .map(({ kind }) => kind)
        .filter((kind) => kind !== 'FunctionDeclaration' && !TYPE_ONLY_STATEMENTS.has(kind)),
    ).toEqual([])
  })

  it('are functions that use none of the others', () => {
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
