import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { compile } from 'tailwindcss'
import tailwindAnimate from 'tailwindcss-animate'
import { describe, expect, it } from 'vitest'
import { collectTailwindSourceFiles } from '../vite/isolated-tailwind-source'

/*
 * A colour class that names no colour of the theme compiles to nothing, and the element keeps
 * its parent's colour with no error anywhere: QA round 20 found the launch card's failure
 * sentence grey under `text-status-error`. This compiles globals.css with Tailwind itself and
 * asks it for every colour class the renderer's source names.
 */

const require = createRequire(import.meta.url)
const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..')
const GLOBALS_CSS = path.join(PROJECT_ROOT, 'src/renderer/src/styles/globals.css')
const SOURCE_PLACEHOLDER = '@source "__OPENWAGGLE_TAILWIND_SOURCE__";'

/** The utilities that take a colour, and the name after them. */
const COLOUR_UTILITY =
  /^(?:text|bg|border(?:-[xytblrse])?|ring|ring-offset|outline|divide|fill|stroke|decoration|placeholder|caret|accent|from|via|to|shadow)-[a-z](?:[a-z0-9-]*[a-z0-9])?$/u
/**
 * Whole words of string literals that read like a colour class and are not one. This is the place
 * for them: CSS's own `box-sizing` and `ResizeObserver` values here, and any word a later change
 * writes as a string, such as a kind named 'to-existing' or 'from-worktree', or a CSS property
 * such as 'stroke-width' or 'border-radius'.
 */
const NOT_COLOUR_CLASSES = new Set(['border-box', 'content-box', 'padding-box'])

async function compileGlobals() {
  const css = readFileSync(GLOBALS_CSS, 'utf8').replace(SOURCE_PLACEHOLDER, '')
  return compile(css, {
    base: path.dirname(GLOBALS_CSS),
    async loadStylesheet(id, base) {
      const file =
        id === 'tailwindcss'
          ? require.resolve('tailwindcss/index.css')
          : require.resolve(id, { paths: [base] })
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') }
    },
    // globals.css loads one plugin.
    async loadModule(id, base) {
      if (id !== 'tailwindcss-animate') throw new Error(`globals.css loads ${id}, not known here`)
      const file = require.resolve(id, { paths: [base] })
      return { path: file, base: path.dirname(file), module: tailwindAnimate }
    },
  })
}

function withoutComments(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:'"`])\/\/.*$/gmu, '$1')
}

/** A class without its variants (after the last `:` outside brackets), `!` or an opacity. */
function utilityOf(word: string) {
  let depth = 0
  let start = 0
  for (let index = 0; index < word.length; index += 1) {
    const character = word[index]
    if (character === '[') depth += 1
    if (character === ']') depth -= 1
    if (character === ':' && depth === 0) start = index + 1
  }
  return word
    .slice(start)
    .replace(/^!|!$/gu, '')
    .replace(/\/[\d.]+$/u, '')
}

/**
 * Each whole word of a string literal, as a class without its variants. A template literal's
 * expressions are read too, without their quotes, so `${failed ? 'text-x' : ''}` gives `text-x`.
 */
function literalWords(source: string) {
  const literals = withoutComments(source).matchAll(
    /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/gu,
  )
  return [...literals].flatMap((literal) =>
    literal[0]
      .slice(1, -1)
      .replace(/\$\{|\}|['"`]/gu, ' ')
      .split(/\s+/u)
      .map(utilityOf),
  )
}

/** The colour classes the renderer's source names, each with the files that name it. */
function colourClassesInSource() {
  const classes = new Map<string, Set<string>>()
  for (const file of collectTailwindSourceFiles(PROJECT_ROOT)) {
    for (const word of literalWords(readFileSync(file, 'utf8'))) {
      if (!COLOUR_UTILITY.test(word) || NOT_COLOUR_CLASSES.has(word)) continue
      const files = classes.get(word) ?? new Set<string>()
      files.add(path.relative(PROJECT_ROOT, file))
      classes.set(word, files)
    }
  }
  return classes
}

describe('the colour classes of the renderer', () => {
  it('each name a colour that globals.css or Tailwind defines', async () => {
    const compiler = await compileGlobals()
    const classes = colourClassesInSource()
    const built = compiler.build([...classes.keys()])
    const missing = [...classes]
      .filter(([name]) => !new RegExp(`\\.${name}(?![\\w-])`, 'u').test(built))
      .map(([name, files]) => `${name} (${[...files].join(', ')})`)

    expect(
      missing,
      'These name no colour of globals.css or Tailwind. A word that only reads like a colour ' +
        "class, such as 'to-existing' or 'stroke-width', goes in NOT_COLOUR_CLASSES.",
    ).toEqual([])
  })

  it('sees a class that names no colour', async () => {
    const compiler = await compileGlobals()
    const built = compiler.build(['text-error-text', 'text-status-error'])

    expect(built).toContain('.text-error-text {')
    expect(built).not.toContain('.text-status-error')
    expect(literalWords("cn('px-2', isMissing && 'hover:text-status-error/50')")).toContain(
      'text-status-error',
    )
    // Review C, round 7: a class in a template literal's expression, and one after a bracketed
    // variant, were thrown away.
    expect(literalWords("`flex ${failed ? 'text-status-error' : 'text-text-muted'}`")).toContain(
      'text-status-error',
    )
    expect(
      literalWords("'data-[state=open]:outline-status-error group-has-[>a]:ring-status-error'"),
    ).toEqual(expect.arrayContaining(['outline-status-error', 'ring-status-error']))
  })
})
