/** Colour roles and contrast arithmetic of the ADR 0024 colour contract. */
export const TEXT_CONTRAST_FLOOR = 4.5
const NON_TEXT_CONTRAST_FLOOR = 3
const CHANNEL_MAX = 255
const S_RGB_BREAKPOINT = 0.04045
const S_RGB_SLOPE = 12.92
const S_RGB_OFFSET = 0.055
const S_RGB_EXPONENT = 1.055
const S_RGB_GAMMA = 2.4
const LUMA_RED = 0.2126
const LUMA_GREEN = 0.7152
const LUMA_BLUE = 0.0722
const LUMINANCE_OFFSET = 0.05
const HEX_BASE = 16
const HEX_CHANNEL_LENGTH = 2
const RED_CHANNEL_START = 1
const GREEN_CHANNEL_START = 3
const BLUE_CHANNEL_START = 5
export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i

export const SURFACE_COLOR_ROLES = [
  'background',
  'surface',
  'surfaceRaised',
  'surfaceHover',
  'surfaceActive',
] as const

export const DECORATIVE_BORDER_COLOR_ROLES = ['border', 'borderStrong'] as const

export const TEXT_COLOR_ROLES = [
  'text',
  'textSubtle',
  'textMuted',
  'textDim',
  'accent',
  'accentDim',
  'success',
  'dangerText',
  'warning',
  'infoText',
  'review',
  'plan',
  'progress',
  'neutral',
] as const

export const NON_TEXT_COLOR_ROLES = ['danger', 'info'] as const

export const PUBLIC_COLOR_ROLES = [
  ...SURFACE_COLOR_ROLES,
  ...DECORATIVE_BORDER_COLOR_ROLES,
  ...TEXT_COLOR_ROLES,
  ...NON_TEXT_COLOR_ROLES,
] as const

export type ColorValues = Readonly<Record<string, string>>

export interface ContrastFailure {
  readonly role: string
  readonly surface: string
  readonly ratio: number
  readonly floor: number
}

export function parseHexColor(hex: string) {
  if (!HEX_COLOR_PATTERN.test(hex)) {
    throw new Error(`Invalid six-digit hex color: ${hex}`)
  }

  return {
    red: Number.parseInt(
      hex.slice(RED_CHANNEL_START, RED_CHANNEL_START + HEX_CHANNEL_LENGTH),
      HEX_BASE,
    ),
    green: Number.parseInt(
      hex.slice(GREEN_CHANNEL_START, GREEN_CHANNEL_START + HEX_CHANNEL_LENGTH),
      HEX_BASE,
    ),
    blue: Number.parseInt(
      hex.slice(BLUE_CHANNEL_START, BLUE_CHANNEL_START + HEX_CHANNEL_LENGTH),
      HEX_BASE,
    ),
  }
}

function channelToLinear(channel: number) {
  const normalized = channel / CHANNEL_MAX
  return normalized <= S_RGB_BREAKPOINT
    ? normalized / S_RGB_SLOPE
    : ((normalized + S_RGB_OFFSET) / S_RGB_EXPONENT) ** S_RGB_GAMMA
}

function relativeLuminance(hex: string) {
  const color = parseHexColor(hex)
  return (
    LUMA_RED * channelToLinear(color.red) +
    LUMA_GREEN * channelToLinear(color.green) +
    LUMA_BLUE * channelToLinear(color.blue)
  )
}

export function contrastRatio(first: string, second: string) {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + LUMINANCE_OFFSET) / (darker + LUMINANCE_OFFSET)
}

function colorValue(colors: ColorValues, role: string) {
  const value = colors[role]
  if (value === undefined) {
    throw new Error(`Missing SDK color role: ${role}`)
  }
  return value
}

function failuresForRoles(colors: ColorValues, roles: readonly string[], floor: number) {
  const failures: ContrastFailure[] = []

  for (const role of roles) {
    const foreground = colorValue(colors, role)
    for (const surface of SURFACE_COLOR_ROLES) {
      const ratio = contrastRatio(foreground, colorValue(colors, surface))
      if (ratio < floor) {
        failures.push({ role, surface, ratio, floor })
      }
    }
  }

  return failures
}

export function findContrastFailures(colors: ColorValues) {
  return [
    ...failuresForRoles(colors, TEXT_COLOR_ROLES, TEXT_CONTRAST_FLOOR),
    ...failuresForRoles(colors, NON_TEXT_COLOR_ROLES, NON_TEXT_CONTRAST_FLOOR),
  ] satisfies ContrastFailure[]
}
