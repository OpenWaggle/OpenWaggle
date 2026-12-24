/**
 * The light Appearance's half of the contrast gate (ADR 0105): it gives a value to every colour the
 * `@theme static` block writes as a literal (check-contrast-forms.ts), its roles meet the floors
 * the dark ones meet, and the Host's own roles (check-contrast-host-roles.ts) are readable in both.
 */
import {
  type ColorValues,
  HEX_COLOR_PATTERN,
  PUBLIC_COLOR_ROLES,
  findContrastFailures,
} from './check-contrast-colors'
import { colorFormIssues } from './check-contrast-forms'
import {
  parseAppearanceVariables,
  parseThemeStaticVariables,
  resolveCssVariable,
} from './check-contrast-css'
import { hostRoleIssues } from './check-contrast-host-roles'

const RATIO_DECIMALS = 2

type CssVariables = ReadonlyMap<string, string>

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
    ...colorFormIssues(theme, light),
    ...hostRoleIssues('Dark Appearance', dark, sourceVariables),
    ...hostRoleIssues('Light Appearance', lightVariables, sourceVariables),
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
