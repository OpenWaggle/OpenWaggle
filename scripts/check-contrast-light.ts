/**
 * The light Appearance's half of the contrast gate (ADR 0103): it gives a value to every colour the
 * `@theme static` block writes as a literal, its roles meet the floors the dark ones meet, and the
 * text on a filled accent is readable in both.
 */
import {
  type ColorValues,
  HEX_COLOR_PATTERN,
  PUBLIC_COLOR_ROLES,
  contrastRatio,
  findContrastFailures,
} from './check-contrast-colors'
import {
  parseAppearanceVariables,
  parseThemeStaticVariables,
  resolveCssVariable,
} from './check-contrast-css'

const TEXT_CONTRAST_FLOOR = 4.5
const RATIO_DECIMALS = 2
const COLOR_VARIABLE_PREFIX = '--color-'
const ACCENT_FILL_VARIABLE = '--color-accent-fill'
const ON_ACCENT_VARIABLE = '--color-on-accent'

type CssVariables = ReadonlyMap<string, string>

/** A literal of the default theme the light block does not override would stay dark in light. */
function literalsLeftDark(theme: CssVariables, light: CssVariables) {
  const issues: string[] = []
  for (const [name, value] of theme) {
    if (!name.startsWith(COLOR_VARIABLE_PREFIX) || !HEX_COLOR_PATTERN.test(value)) continue
    if (!light.has(name)) issues.push(`Light Appearance has no value for ${name}`)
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
  try {
    theme = parseThemeStaticVariables(css)
    light = parseAppearanceVariables(css, 'light')
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
  if (light === undefined) return ['Host stylesheet has no light Appearance block']

  const lightVariables = new Map([...theme, ...light])
  const issues = [
    ...literalsLeftDark(theme, light),
    ...onAccentIssues('Dark Appearance', theme),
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
