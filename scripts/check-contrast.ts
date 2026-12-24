/** Contrast and host-source gate for the ADR 0024 public color contract. */
import { readFileSync } from 'node:fs'
import {
  DEFAULT_EXTENSION_THEME_TOKENS,
  SOURCE_EXTENSION_THEME_CSS_VARIABLES,
} from '../packages/extension-sdk/src/theme-data.js'
import {
  type ColorValues,
  HEX_COLOR_PATTERN,
  PUBLIC_COLOR_ROLES,
  findContrastFailures,
} from './check-contrast-colors'
import { parseThemeStaticVariables, resolveCssVariable } from './check-contrast-css'
import { checkLightAppearance } from './check-contrast-light'
import { isInvokedDirectly } from './support/direct-invocation'

const GLOBALS_CSS_URL = new URL('../src/renderer/src/styles/globals.css', import.meta.url)

const PUBLIC_COLOR_ROLE_COUNT = 23
const RATIO_DECIMALS = 2

function compareContractKeys(label: string, values: ColorValues) {
  const issues: string[] = []
  const expected = new Set<string>(PUBLIC_COLOR_ROLES)
  const actual = Object.keys(values)
  const missing = PUBLIC_COLOR_ROLES.filter((role) => !(role in values))
  const unexpected = actual.filter((role) => !expected.has(role)).sort()

  if (missing.length > 0) issues.push(`${label} is missing roles: ${missing.join(', ')}`)
  if (unexpected.length > 0) issues.push(`${label} has unexpected roles: ${unexpected.join(', ')}`)
  return issues
}

export function validatePublicColorContract(colors: ColorValues, sourceVariables: ColorValues) {
  const issues: string[] = []
  // Typed as number so the check still runs, and reads, when the role list changes.
  const definedRoleCount: number = PUBLIC_COLOR_ROLES.length
  if (definedRoleCount !== PUBLIC_COLOR_ROLE_COUNT) {
    issues.push(
      `Contrast gate defines ${definedRoleCount} roles; ADR 0024 requires ${PUBLIC_COLOR_ROLE_COUNT}`,
    )
  }
  issues.push(...compareContractKeys('SDK color contract', colors))
  issues.push(...compareContractKeys('Host color mapping', sourceVariables))
  return issues
}

function comparableColor(value: string) {
  const trimmed = value.trim()
  return HEX_COLOR_PATTERN.test(trimmed) ? trimmed.toLowerCase() : trimmed
}

export function validateHostColorVariables(
  css: string,
  colors: ColorValues,
  sourceVariables: ColorValues,
) {
  let variables: ReadonlyMap<string, string>
  try {
    variables = parseThemeStaticVariables(css)
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }

  const issues: string[] = []
  for (const role of PUBLIC_COLOR_ROLES) {
    const variableName = sourceVariables[role]
    const expected = colors[role]
    if (variableName === undefined || expected === undefined) continue

    const actual = resolveCssVariable(variableName, variables)
    if (actual === undefined) {
      issues.push(`Host variable ${variableName} for ${role} is missing or unresolved`)
      continue
    }
    if (comparableColor(actual) !== comparableColor(expected)) {
      issues.push(
        `Host variable ${variableName} for ${role} is ${actual}; SDK default is ${expected}`,
      )
    }
  }
  return issues
}

export function checkContrastGate(
  css: string,
  colors: ColorValues = DEFAULT_EXTENSION_THEME_TOKENS.color,
  sourceVariables: ColorValues = SOURCE_EXTENSION_THEME_CSS_VARIABLES.color,
) {
  const contractIssues = validatePublicColorContract(colors, sourceVariables)
  const issues = [...contractIssues, ...validateHostColorVariables(css, colors, sourceVariables)]
  if (contractIssues.length > 0) return issues
  issues.push(...checkLightAppearance(css, sourceVariables))

  try {
    for (const failure of findContrastFailures(colors)) {
      issues.push(
        `${failure.role} on ${failure.surface} is ${failure.ratio.toFixed(RATIO_DECIMALS)}:1; requires ${failure.floor}:1`,
      )
    }
  } catch (error) {
    issues.push(error instanceof Error ? error.message : String(error))
  }
  return issues
}

function main() {
  const issues = checkContrastGate(readFileSync(GLOBALS_CSS_URL, 'utf8'))
  if (issues.length > 0) {
    console.error(`Contrast check failed (${issues.length}):`)
    for (const issue of issues) console.error(`- ${issue}`)
    process.exitCode = 1
    return
  }

  console.log(
    'Contrast check passed: 16 contrast roles, 5 surfaces, 23 host defaults, the Host roles and hover on a card, dark and light.',
  )
}

if (isInvokedDirectly(import.meta.url)) {
  main()
}
