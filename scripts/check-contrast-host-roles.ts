/**
 * Host colour roles outside the extension contract that the gate measures (ADR 0105): the text on
 * each filled accent, and every text role on each Host surface, in a dark and a light window.
 */
import {
  type ColorValues,
  HEX_COLOR_PATTERN,
  NON_TEXT_COLOR_ROLES,
  TEXT_COLOR_ROLES,
  TEXT_CONTRAST_FLOOR,
  contrastRatio,
} from './check-contrast-colors'
import { resolveCssVariable } from './check-contrast-css'

const RATIO_DECIMALS = 2
const NON_TEXT_CONTRAST_FLOOR = 3
const ON_ACCENT_VARIABLE = '--color-on-accent'
/** The fills `--color-on-accent` is drawn on: a filled accent and its gradient's lower end. */
const ACCENT_FILL_VARIABLES = ['--color-accent-fill', '--color-accent-fill-dim'] as const
/** Surfaces only the Host draws, which every text role sits on as it does on the contract's. */
const HOST_SURFACE_VARIABLES = ['--color-bg-card', '--color-bg-title-bar'] as const
/**
 * The surfaces a card's own descendants draw: a hovered or selected row and a well. Light steps
 * them down inside a card (`:is(.bg-bg-card, [data-surface="card"])`), so text is measured on the
 * values a card's descendants read.
 */
const CARD_SURFACE_VARIABLES = ['--color-bg-hover', '--color-bg-tertiary'] as const
/**
 * Marks the Host draws on a colour of its own, at the 3:1 of a non-text mark: the thumb of a
 * switch that is off, on its track. An on switch's thumb on the fill is not here: it is under 3:1
 * in both Appearances (dark 1.67:1, light 2.03:1), and the fill against the off track says "on".
 */
const HOST_MARKS = [['--color-text-tertiary', '--color-switch-track']] as const

/**
 * Grey steps light draws with no text contrast to lean on, each with a floor just under today's
 * ratio so that a step cannot collapse into its ground: the off switch's track on the card (1.35),
 * a card's hover (1.10) and well (1.06) on the card, and the card on the page (1.13). The first
 * colour of a step is read inside a card when `inCard` is true.
 */
const LIGHT_STEPS = [
  { step: '--color-switch-track', ground: '--color-bg-card', floor: 1.3, inCard: false },
  { step: '--color-bg-hover', ground: '--color-bg-card', floor: 1.08, inCard: true },
  { step: '--color-bg-tertiary', ground: '--color-bg-card', floor: 1.05, inCard: true },
  { step: '--color-bg-card', ground: '--color-bg', floor: 1.1, inCard: false },
] as const

type CssVariables = ReadonlyMap<string, string>

function hexOf(name: string, variables: CssVariables) {
  const value = resolveCssVariable(name, variables)
  return value !== undefined && HEX_COLOR_PATTERN.test(value) ? value : undefined
}

function ratioIssue(label: string, foreground: string, background: string, floor: number) {
  const ratio = contrastRatio(foreground, background)
  return ratio < floor ? `${label} is ${ratio.toFixed(RATIO_DECIMALS)}:1; requires ${floor}:1` : []
}

function onAccentIssues(label: string, variables: CssVariables) {
  const text = hexOf(ON_ACCENT_VARIABLE, variables)
  return ACCENT_FILL_VARIABLES.flatMap((fill) => {
    const background = hexOf(fill, variables)
    if (text === undefined || background === undefined) {
      return [`${label} ${ON_ACCENT_VARIABLE} and ${fill} must resolve to hex`]
    }
    return ratioIssue(
      `${label} ${ON_ACCENT_VARIABLE} on ${fill}`,
      text,
      background,
      TEXT_CONTRAST_FLOOR,
    )
  })
}

function surfaceIssues(
  label: string,
  surfaces: readonly string[],
  variables: CssVariables,
  sourceVariables: ColorValues,
) {
  const floors = [
    ...TEXT_COLOR_ROLES.map((role) => [role, TEXT_CONTRAST_FLOOR] as const),
    ...NON_TEXT_COLOR_ROLES.map((role) => [role, NON_TEXT_CONTRAST_FLOOR] as const),
  ]
  return surfaces.flatMap((surface) => {
    const background = hexOf(surface, variables)
    if (background === undefined) return [`${label} ${surface} must resolve to hex`]
    return floors.flatMap(([role, floor]) => {
      const variable = sourceVariables[role]
      const foreground = variable === undefined ? undefined : hexOf(variable, variables)
      if (foreground === undefined) return []
      return ratioIssue(`${label} ${role} on ${surface}`, foreground, background, floor)
    })
  })
}

function markIssues(label: string, variables: CssVariables) {
  return HOST_MARKS.flatMap(([mark, ground]) => {
    const foreground = hexOf(mark, variables)
    const background = hexOf(ground, variables)
    if (foreground === undefined || background === undefined) {
      return [`${label} ${mark} and ${ground} must resolve to hex`]
    }
    return ratioIssue(
      `${label} ${mark} on ${ground}`,
      foreground,
      background,
      NON_TEXT_CONTRAST_FLOOR,
    )
  })
}

function stepIssues(label: string, variables: CssVariables, cardVariables: CssVariables) {
  return LIGHT_STEPS.flatMap(({ step, ground, floor, inCard }) => {
    const foreground = hexOf(step, inCard ? cardVariables : variables)
    const background = hexOf(ground, variables)
    const where = inCard ? ' in a card' : ''
    if (foreground === undefined || background === undefined) {
      return [`${label} ${step}${where} and ${ground} must resolve to hex`]
    }
    return ratioIssue(`${label} step ${step}${where} on ${ground}`, foreground, background, floor)
  })
}

/**
 * The Host roles' issues in one Appearance, whose variables are the ones a window of it draws.
 * `cardVariables` are the ones a card's descendants read, when the Appearance changes any there;
 * that Appearance (light) also keeps its grey steps apart.
 */
export function hostRoleIssues(
  label: string,
  variables: CssVariables,
  sourceVariables: ColorValues,
  cardVariables?: CssVariables,
) {
  return [
    ...onAccentIssues(label, variables),
    ...surfaceIssues(label, HOST_SURFACE_VARIABLES, variables, sourceVariables),
    ...(cardVariables === undefined
      ? []
      : surfaceIssues(
          `${label} on a card,`,
          CARD_SURFACE_VARIABLES,
          cardVariables,
          sourceVariables,
        )),
    ...(cardVariables === undefined ? [] : stepIssues(label, variables, cardVariables)),
    ...markIssues(label, variables),
  ]
}
