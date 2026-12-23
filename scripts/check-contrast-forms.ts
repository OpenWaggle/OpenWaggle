/**
 * The colour forms the gate reads in the Host stylesheet's theme blocks (ADR 0105). The list is
 * closed: a value in any other form is refused by name, so the gate never guesses whether a value
 * holds a colour of its own.
 */
import { HEX_COLOR_PATTERN } from './check-contrast-colors'

const COLOR_VARIABLE_PREFIX = '--color-'
const WHITESPACE_PATTERN = /\s+/g
const TOKEN_REFERENCE_PATTERN = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i
const TOKEN_TINT_PATTERN =
  /^color-mix\(\s*in srgb\s*,\s*var\(\s*(--[a-z0-9-]+)\s*\)\s+\d+(?:\.\d+)?%\s*,\s*transparent\s*\)$/i
const THEME_FORMS =
  'a six-digit hex, a var() of one token, or a color-mix in srgb of one token with transparent'

const NO_LITERAL = 'names a token that does not exist, holds no colour, or leads back to itself'

type CssVariables = ReadonlyMap<string, string>

function oneLine(value: string) {
  return value.replace(WHITESPACE_PATTERN, ' ').trim()
}

function colorEntries(variables: CssVariables) {
  return [...variables]
    .filter(([name]) => name.startsWith(COLOR_VARIABLE_PREFIX))
    .map(([name, value]) => [name, oneLine(value)] as const)
}

/** The token a `var()` or a tint is made of, or undefined for any other value. */
function tokenOf(value: string) {
  return (TOKEN_REFERENCE_PATTERN.exec(value) ?? TOKEN_TINT_PATTERN.exec(value))?.[1]
}

/**
 * True when the tokens a colour is made of end at a six-digit hex: each one exists, the last holds
 * a colour, and none leads back to a token already passed, which a browser draws as no colour.
 */
function endsAtLiteral(name: string, variables: CssVariables) {
  const passed = new Set<string>()
  let current = name
  while (!passed.has(current)) {
    passed.add(current)
    const value = variables.get(current)
    if (value === undefined) return false
    const next = tokenOf(oneLine(value))
    if (next === undefined) return HEX_COLOR_PATTERN.test(oneLine(value))
    current = next
  }
  return false
}

/**
 * A colour of the default theme is a literal, which light must replace, or made of one token, which
 * follows that token into light.
 */
function themeIssue(name: string, value: string, theme: CssVariables, light: CssVariables) {
  if (tokenOf(value) !== undefined) {
    return endsAtLiteral(name, theme) ? undefined : `${name} in @theme static ${NO_LITERAL}`
  }
  if (!HEX_COLOR_PATTERN.test(value)) {
    return `${name} in @theme static is ${value}; the gate reads ${THEME_FORMS}`
  }
  return light.has(name) ? undefined : `Light Appearance has no value for ${name}`
}

/**
 * A light value is a hex of its own or one token that exists. "Its own" is measured against the
 * literal of the default theme, the colour that would stay dark. A token the theme derives may
 * take in light the colour it resolves to in dark: `--color-accent-fill` is bright amber in both.
 */
function lightIssue(name: string, value: string, theme: CssVariables, merged: CssVariables) {
  const dark = theme.get(name)
  if (dark === undefined) {
    return `Light Appearance sets ${name}, which @theme static does not declare`
  }
  if (TOKEN_REFERENCE_PATTERN.test(value)) {
    return endsAtLiteral(name, merged)
      ? undefined
      : `Light Appearance value of ${name} ${NO_LITERAL}`
  }
  if (!HEX_COLOR_PATTERN.test(value)) {
    return `Light Appearance value of ${name} must be a six-digit hex or a var() of one token: ${value}`
  }
  return value.toLowerCase() === oneLine(dark).toLowerCase()
    ? `Light Appearance repeats the dark value of ${name}; a colour both share is a var() of another token in @theme static`
    : undefined
}

/** Every `--color-*` of the two blocks is in a form the gate reads, and no literal stays dark. */
export function colorFormIssues(theme: CssVariables, light: CssVariables) {
  const merged = new Map([...theme, ...light])
  const issues: string[] = []
  for (const [name, value] of colorEntries(theme)) {
    const issue = themeIssue(name, value, theme, light)
    if (issue !== undefined) issues.push(issue)
  }
  for (const [name, value] of colorEntries(light)) {
    const issue = lightIssue(name, value, theme, merged)
    if (issue !== undefined) issues.push(issue)
  }
  return issues
}
