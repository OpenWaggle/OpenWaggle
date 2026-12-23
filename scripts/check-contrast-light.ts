/**
 * The light Appearance's half of the contrast gate (ADR 0103): it gives a value to every colour the
 * `@theme static` block writes as a literal, its roles meet the floors the dark ones meet, and the
 * text on a filled accent is readable in both.
 */
import {
  type ColorValues,
  HEX_COLOR_PATTERN,
  PUBLIC_COLOR_ROLES,
  TEXT_CONTRAST_FLOOR,
  contrastRatio,
  findContrastFailures,
} from './check-contrast-colors'
import {
  parseAppearanceVariables,
  parseThemeStaticVariables,
  resolveCssVariable,
} from './check-contrast-css'

const RATIO_DECIMALS = 2
const COLOR_VARIABLE_PREFIX = '--color-'
const ACCENT_FILL_VARIABLE = '--color-accent-fill'
const ON_ACCENT_VARIABLE = '--color-on-accent'

type CssVariables = ReadonlyMap<string, string>

/** A colour written out (a hex of any length, `rgb()`, `oklch()`…), alone or inside a `color-mix`. */
const WRITTEN_COLOR_PATTERN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i
const TOKEN_REFERENCE_PATTERN = /var\(\s*--[a-z0-9-]+\s*\)/gi
/** The words a `color-mix` of tokens is made of besides the tokens: none of them is a colour. */
const MIX_WORD_PATTERN =
  /\b(?:color-mix|in|srgb-linear|srgb|display-p3|xyz-d50|xyz-d65|xyz|oklab|oklch|lab|lch|hsl|hwb|shorter|longer|increasing|decreasing|hue|transparent|currentcolor|inherit|none)\b/gi
const WORD_PATTERN = /[a-z]{3,}/i
/**
 * The forms a light value may take, itself or through a `var()` of one token: a hex of a legal
 * length, a colour function, or a keyword that holds no colour. A colour name is not one of them:
 * write the hex. What a function holds is not read.
 */
const LIGHT_VALUE_PATTERN =
  /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(.*\)|transparent|currentcolor)$/i

/**
 * True for a value with a colour of its own: written out, or a name such as `white`, alone or
 * mixed with a token. A value made of tokens alone follows them into light.
 */
function holdsLiteralColor(value: string) {
  if (WRITTEN_COLOR_PATTERN.test(value)) return true
  const besidesTokens = value.replace(TOKEN_REFERENCE_PATTERN, '').replace(MIX_WORD_PATTERN, '')
  return WORD_PATTERN.test(besidesTokens)
}

/** What is wrong with the light value of one literal colour, or undefined when it has its own. */
function literalIssue(name: string, dark: string, light: CssVariables, merged: CssVariables) {
  const lightValue = light.get(name)
  if (lightValue === undefined) return `Light Appearance has no value for ${name}`
  if (lightValue.toLowerCase() === dark.toLowerCase()) {
    return `Light Appearance repeats the dark value of ${name}; a colour both share is a var() of another token in @theme static`
  }
  // A `var()` of one token resolves to that token's value; any other value comes back as written.
  const resolved = resolveCssVariable(name, merged)
  if (resolved === undefined) {
    return `Light Appearance value of ${name} names a token that does not exist`
  }
  return LIGHT_VALUE_PATTERN.test(resolved)
    ? undefined
    : `Light Appearance value of ${name} must be a hex, a colour function or a var() of one token: ${lightValue}`
}

/**
 * A colour of the default theme that names no other token would stay dark in light, unless the
 * light block gives it a value of its own that resolves. One derived from tokens alone follows them.
 */
function literalsLeftDark(theme: CssVariables, light: CssVariables) {
  const issues: string[] = []
  const merged = new Map([...theme, ...light])
  for (const [name, value] of theme) {
    if (!name.startsWith(COLOR_VARIABLE_PREFIX) || !holdsLiteralColor(value)) continue
    const issue = literalIssue(name, value, light, merged)
    if (issue !== undefined) issues.push(issue)
  }
  return issues
}

function roleColors(variables: CssVariables, sourceVariables: ColorValues, issues: string[]) {
  const colors: Record<string, string> = {}
  for (const role of PUBLIC_COLOR_ROLES) {
    const variableName = sourceVariables[role]
    if (variableName === undefined) continue
    const value = resolveCssVariable(variableName, variables)
    if (value === undefined || !HEX_COLOR_PATTERN.test(value)) {
      issues.push(`Light Appearance value of ${variableName} for ${role} is not a six-digit hex`)
      continue
    }
    colors[role] = value
  }
  return colors
}

function onAccentIssues(label: string, variables: CssVariables) {
  const fill = resolveCssVariable(ACCENT_FILL_VARIABLE, variables)
  const text = resolveCssVariable(ON_ACCENT_VARIABLE, variables)
  if (fill === undefined || text === undefined) {
    return [`${label} is missing ${ACCENT_FILL_VARIABLE} or ${ON_ACCENT_VARIABLE}`]
  }
  if (!HEX_COLOR_PATTERN.test(fill) || !HEX_COLOR_PATTERN.test(text)) {
    return [`${label} ${ACCENT_FILL_VARIABLE} and ${ON_ACCENT_VARIABLE} must resolve to hex`]
  }
  const ratio = contrastRatio(text, fill)
  return ratio < TEXT_CONTRAST_FLOOR
    ? [
        `${label} ${ON_ACCENT_VARIABLE} on ${ACCENT_FILL_VARIABLE} is ${ratio.toFixed(RATIO_DECIMALS)}:1; requires ${TEXT_CONTRAST_FLOOR}:1`,
      ]
    : []
}

export function checkLightAppearance(css: string, sourceVariables: ColorValues) {
  let theme: CssVariables
  let light: CssVariables | undefined
  let dark: CssVariables
  try {
    theme = parseThemeStaticVariables(css)
    light = parseAppearanceVariables(css, 'light')
    // The dark block is unlayered, so its values are the ones a dark window draws.
    dark = new Map([...theme, ...(parseAppearanceVariables(css, 'dark') ?? [])])
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
  if (light === undefined) return ['Host stylesheet has no light Appearance block']

  const lightVariables = new Map([...theme, ...light])
  const issues = [
    ...literalsLeftDark(theme, light),
    ...onAccentIssues('Dark Appearance', dark),
    ...onAccentIssues('Light Appearance', lightVariables),
  ]
  const colors = roleColors(lightVariables, sourceVariables, issues)
  if (Object.keys(colors).length !== PUBLIC_COLOR_ROLES.length) return issues

  for (const failure of findContrastFailures(colors)) {
    issues.push(
      `Light Appearance ${failure.role} on ${failure.surface} is ${failure.ratio.toFixed(RATIO_DECIMALS)}:1; requires ${failure.floor}:1`,
    )
  }
  return issues
}
