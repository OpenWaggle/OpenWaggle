/** Reads custom properties out of the Host stylesheet's theme blocks. */
const CSS_VALUE_CAPTURE_INDEX = 2
const CSS_DECLARATION_PATTERN = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g
const CSS_VARIABLE_REFERENCE_PATTERN = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i

function blockVariables(css: string, opening: RegExpExecArray, label: string) {
  const blockStart = opening.index + opening[0].length
  const blockEnd = css.indexOf('\n}', blockStart)
  if (blockEnd === -1) {
    throw new Error(`Host stylesheet has an unterminated ${label} block`)
  }

  // A declaration inside a comment declares nothing.
  const declarations = css.slice(blockStart, blockEnd).replace(CSS_COMMENT_PATTERN, '')
  const variables = new Map<string, string>()
  for (const match of declarations.matchAll(CSS_DECLARATION_PATTERN)) {
    const name = match[1]
    const value = match[CSS_VALUE_CAPTURE_INDEX]
    if (name !== undefined && value !== undefined) variables.set(name, value.trim())
  }
  return variables
}

export function parseThemeStaticVariables(css: string) {
  const opening = /@theme\s+static\s*\{/i.exec(css)
  if (opening === null) {
    throw new Error('Host stylesheet has no @theme static block')
  }
  return blockVariables(css, opening, '@theme static')
}

/**
 * The custom properties one Appearance overrides, or undefined when the stylesheet has no block for
 * it. It reads the first block of that Appearance: a second one is not merged, so a value moved
 * there is reported as missing.
 */
export function parseAppearanceVariables(css: string, appearance: 'light' | 'dark') {
  const opening = new RegExp(`:root\\[data-theme="${appearance}"\\]\\s*\\{`).exec(css)
  return opening === null ? undefined : blockVariables(css, opening, `${appearance} Appearance`)
}

/**
 * The custom properties the light Appearance sets inside a card (`.bg-bg-card`, or a box that opts
 * in with `data-surface="card"`), where hover and wells step down once more, or undefined when the
 * stylesheet has no block with exactly that selector (ADR 0105).
 */
export function parseLightCardVariables(css: string) {
  const opening =
    /\n:root\[data-theme="light"\] :is\(\.bg-bg-card, \[data-surface="card"\]\) \{\n/.exec(css)
  return opening === null ? undefined : blockVariables(css, opening, 'light card')
}

export function resolveCssVariable(
  name: string,
  variables: ReadonlyMap<string, string>,
  visited = new Set<string>(),
): string | undefined {
  if (visited.has(name)) return undefined
  const value = variables.get(name)
  if (value === undefined) return undefined

  const reference = CSS_VARIABLE_REFERENCE_PATTERN.exec(value)
  if (reference === null) return value
  const target = reference[1]
  if (target === undefined) return undefined

  const nextVisited = new Set(visited)
  nextVisited.add(name)
  return resolveCssVariable(target, variables, nextVisited)
}
