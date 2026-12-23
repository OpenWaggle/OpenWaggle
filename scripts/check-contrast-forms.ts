/**
 * The colour forms the gate reads in the Host stylesheet's theme blocks (ADR 0103). The list is
 * closed: a value in any other form is refused by name, so the gate never guesses whether a value
 * holds a colour of its own.
 */
import { HEX_COLOR_PATTERN } from './check-contrast-colors'
import { resolveCssVariable } from './check-contrast-css'

const COLOR_VARIABLE_PREFIX = '--color-'
const WHITESPACE_PATTERN = /\s+/g
const TOKEN_REFERENCE_PATTERN = /^var\(\s*--[a-z0-9-]+\s*\)$/i
const TOKEN_TINT_PATTERN =
  /^color-mix\(\s*in srgb\s*,\s*var\(\s*--[a-z0-9-]+\s*\)\s+\d+(?:\.\d+)?%\s*,\s*transparent\s*\)$/i
const THEME_FORMS =
  'a six-digit hex, a var() of one token, or a color-mix in srgb of one token with transparent'

type CssVariables = ReadonlyMap<string, string>

function oneLine(value: string) {
  return value.replace(WHITESPACE_PATTERN, ' ').trim()
}

function colorEntries(variables: CssVariables) {
  return [...variables]
    .filter(([name]) => name.startsWith(COLOR_VARIABLE_PREFIX))
    .map(([name, value]) => [name, oneLine(value)] as const)
}

/**
 * A colour of the default theme is a literal, which light must replace, or made of one token, which
 * follows that token into light.
 */
function themeIssue(name: string, value: string, theme: CssVariables, light: CssVariables) {
  if (TOKEN_TINT_PATTERN.test(value)) return undefined
  if (TOKEN_REFERENCE_PATTERN.test(value)) {
    return resolveCssVariable(name, theme) === undefined
      ? `${name} in @theme static names a token that does not exist, or itself`
      : undefined
  }
  if (!HEX_COLOR_PATTERN.test(value)) {
    return `${name} in @theme static is ${value}; the gate reads ${THEME_FORMS}`
  }
  return light.has(name) ? undefined : `Light Appearance has no value for ${name}`
}

/** A light value is a hex of its own or one token that exists. */
function lightIssue(name: string, value: string, theme: CssVariables, merged: CssVariables) {
  const dark = theme.get(name)
  if (dark === undefined) {
    return `Light Appearance sets ${name}, which @theme static does not declare`
  }
  if (TOKEN_REFERENCE_PATTERN.test(value)) {
    return resolveCssVariable(name, merged) === undefined
      ? `Light Appearance value of ${name} names a token that does not exist, or itself`
      : undefined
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
