import { readFileSync } from 'node:fs'
import { parseThemeStaticVariables } from '../../check-contrast-css.ts'

const GLOBALS_CSS_URL = new URL('../../../src/renderer/src/styles/globals.css', import.meta.url)

export interface DeclaredThemeTokens {
  readonly colorRoles: ReadonlySet<string>
  readonly textScales: ReadonlySet<string>
}

const BUILTIN_TEXT_SCALES = new Set(['3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl'])

const BUILTIN_TEXT_KEYWORDS = new Set([
  'left',
  'center',
  'right',
  'justify',
  'start',
  'end',
  'wrap',
  'nowrap',
  'balance',
  'pretty',
  'ellipsis',
  'clip',
  'inherit',
  'current',
  'transparent',
])

const BUILTIN_TEXT_SHADOW_KEYWORDS = new Set([
  '2xs',
  'xs',
  'sm',
  'md',
  'lg',
  'none',
  'initial',
  'transparent',
  'current',
  'inherit',
])

const BUILTIN_BG_KEYWORDS = new Set([
  'transparent',
  'current',
  'inherit',
  'none',
  'radial',
  'conic',
  'linear',
  'auto',
  'cover',
  'contain',
  'size-auto',
  'size-cover',
  'size-contain',
  'top',
  'bottom',
  'left',
  'right',
  'center',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'left-top',
  'left-bottom',
  'right-top',
  'right-bottom',
  'repeat',
  'no-repeat',
  'repeat-x',
  'repeat-y',
  'repeat-round',
  'repeat-space',
  'fixed',
  'local',
  'scroll',
  'clip-border',
  'clip-padding',
  'clip-content',
  'clip-text',
  'origin-border',
  'origin-padding',
  'origin-content',
  'blend-normal',
  'blend-multiply',
  'blend-screen',
  'blend-overlay',
  'blend-darken',
  'blend-lighten',
  'blend-color-dodge',
  'blend-color-burn',
  'blend-hard-light',
  'blend-soft-light',
  'blend-difference',
  'blend-exclusion',
  'blend-hue',
  'blend-saturation',
  'blend-color',
  'blend-luminosity',
])

const BUILTIN_BORDER_KEYWORDS = new Set([
  'x',
  'y',
  't',
  'r',
  'b',
  'l',
  's',
  'e',
  'bs',
  'be',
  'solid',
  'dashed',
  'dotted',
  'double',
  'hidden',
  'none',
  'collapse',
  'separate',
  'transparent',
  'current',
  'inherit',
])

const BORDER_COLOR_KEYWORDS = new Set(['transparent', 'current', 'inherit'])
const BG_GRADIENT_PATTERN =
  /^(?:(?:gradient|linear)-to-(?:t|tr|r|br|b|bl|l|tl)|(?:linear|conic)-\d+)$/u
const BG_ARBITRARY_SUBFAMILY_PATTERN = /^(?:size|position|linear|radial|conic)-(?:\[.+\]|\(.+\))$/u
const BORDER_WIDTH_PATTERN = /^\d+$/u
const BORDER_SPACING_PATTERN = /^spacing-(?:[xy]-)?(?:\d+(?:\.\d+)?|px)$/u
const BORDER_ARBITRARY_SUBFAMILY_PATTERN =
  /^(?:(?:x|y|t|r|b|l|s|e|bs|be)|spacing(?:-[xy])?)-(?:\[.+\]|\(.+\))$/u
const BORDER_SIDE_PREFIX_PATTERN = /^(?:x|y|t|r|b|l|s|e|bs|be)-(.+)$/u
const TRAILING_MODIFIER_PATTERN = /\/(?:[0-9.]+|[a-z0-9-]+|\[[^\]]+\]|\([^)]+\))$/u
const PLAIN_TOKEN_SUFFIX_PATTERN = /^[a-z0-9-]+$/u

let cachedGlobalsTokens: DeclaredThemeTokens | undefined

export function parseDeclaredThemeTokens(css: string) {
  const variables = parseThemeStaticVariables(css)
  const colorRoles = new Set<string>()
  const textScales = new Set<string>()

  for (const name of variables.keys()) {
    if (name.startsWith('--color-')) {
      colorRoles.add(name.slice('--color-'.length))
      continue
    }
    if (name.startsWith('--text-')) {
      const scale = name.slice('--text-'.length)
      if (!scale.includes('--')) {
        textScales.add(scale)
      }
    }
  }

  return { colorRoles, textScales } satisfies DeclaredThemeTokens
}

export function loadGlobalsThemeTokens() {
  if (cachedGlobalsTokens === undefined) {
    cachedGlobalsTokens = parseDeclaredThemeTokens(readFileSync(GLOBALS_CSS_URL, 'utf8'))
  }
  return cachedGlobalsTokens
}

function isValidTextSuffix(suffix: string, tokens: DeclaredThemeTokens) {
  if (
    tokens.textScales.has(suffix) ||
    tokens.colorRoles.has(suffix) ||
    BUILTIN_TEXT_SCALES.has(suffix) ||
    BUILTIN_TEXT_KEYWORDS.has(suffix)
  ) {
    return true
  }
  if (suffix.startsWith('shadow-')) {
    const shadowRest = suffix.slice('shadow-'.length)
    return BUILTIN_TEXT_SHADOW_KEYWORDS.has(shadowRest) || tokens.colorRoles.has(shadowRest)
  }
  return false
}

function isValidBgSuffix(suffix: string, tokens: DeclaredThemeTokens) {
  return (
    tokens.colorRoles.has(suffix) ||
    BUILTIN_BG_KEYWORDS.has(suffix) ||
    BG_GRADIENT_PATTERN.test(suffix)
  )
}

function isValidBorderSuffix(suffix: string, tokens: DeclaredThemeTokens) {
  if (
    tokens.colorRoles.has(suffix) ||
    BUILTIN_BORDER_KEYWORDS.has(suffix) ||
    BORDER_WIDTH_PATTERN.test(suffix) ||
    BORDER_SPACING_PATTERN.test(suffix)
  ) {
    return true
  }
  const sideMatch = BORDER_SIDE_PREFIX_PATTERN.exec(suffix)
  if (sideMatch?.[1] === undefined) return false
  const rest = sideMatch[1]
  return (
    BORDER_WIDTH_PATTERN.test(rest) ||
    BORDER_COLOR_KEYWORDS.has(rest) ||
    tokens.colorRoles.has(rest)
  )
}

function isArbitraryOrNonPlainSuffix(suffix: string) {
  return (
    suffix.length === 0 ||
    suffix.startsWith('[') ||
    suffix.startsWith('(') ||
    !PLAIN_TOKEN_SUFFIX_PATTERN.test(suffix)
  )
}

export function isUndefinedThemeUtility(candidate: string, tokens: DeclaredThemeTokens) {
  const base = candidate.replace(TRAILING_MODIFIER_PATTERN, '')

  if (base.startsWith('text-')) {
    const suffix = base.slice('text-'.length)
    return !isArbitraryOrNonPlainSuffix(suffix) && !isValidTextSuffix(suffix, tokens)
  }

  if (base.startsWith('bg-')) {
    const suffix = base.slice('bg-'.length)
    if (BG_ARBITRARY_SUBFAMILY_PATTERN.test(suffix) || isArbitraryOrNonPlainSuffix(suffix)) {
      return false
    }
    return !isValidBgSuffix(suffix, tokens)
  }

  if (base.startsWith('border-')) {
    const suffix = base.slice('border-'.length)
    if (BORDER_ARBITRARY_SUBFAMILY_PATTERN.test(suffix) || isArbitraryOrNonPlainSuffix(suffix)) {
      return false
    }
    return !isValidBorderSuffix(suffix, tokens)
  }

  return false
}
