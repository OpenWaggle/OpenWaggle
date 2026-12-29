import type { VisualizationCheckAppearance } from '@shared/types/inline-visualization-check'

/**
 * The theme a Visualization check sends its frame, as the window sends it
 * (`hostVisualizationTheme` in the renderer's inline-visualization-host.ts): the public variable
 * names fragments style with, each from the app token the window reads it from. The values are the
 * light and dark themes' own (`src/renderer/src/styles/globals.css`); a unit test compares them.
 */

/** The window's public name mapped to the app token it reads the value from. */
export const VISUALIZATION_THEME_TOKEN_MAP = {
  '--background': '--color-bg',
  '--foreground': '--color-text-primary',
  '--card': '--color-bg-secondary',
  '--card-foreground': '--color-text-primary',
  '--popover': '--color-bg-tertiary',
  '--popover-foreground': '--color-text-primary',
  '--primary': '--color-info-text',
  '--primary-foreground': '--color-bg',
  '--secondary': '--color-bg-hover',
  '--secondary-foreground': '--color-text-primary',
  '--muted': '--color-bg-active',
  '--muted-foreground': '--color-text-tertiary',
  '--accent': '--color-bg-active',
  '--accent-foreground': '--color-info-text',
  '--destructive': '--color-error-text',
  '--border': '--color-border-light',
  '--input': '--color-border-light',
  '--ring': '--color-info-text',
  '--blue': '--color-info-text',
  '--orange': '--color-warning',
  '--green': '--color-success',
  '--red': '--color-error-text',
  '--purple': '--color-review',
  '--yellow': '--color-accent',
  '--viz-series-1': '--color-info-text',
  '--viz-series-2': '--color-warning',
  '--viz-series-3': '--color-success',
  '--viz-series-4': '--color-review',
  '--viz-series-5': '--color-plan',
  '--viz-series-6': '--color-progress',
} as const

/** App tokens by theme: the values the window computes from `globals.css`. */
export const VISUALIZATION_THEME_VALUES = {
  dark: {
    '--color-bg': '#141719',
    '--color-text-primary': '#e7e9ee',
    '--color-bg-secondary': '#1a1d22',
    '--color-bg-tertiary': '#20242b',
    '--color-info-text': '#60a5fa',
    '--color-bg-hover': '#262b33',
    '--color-bg-active': '#2b313a',
    '--color-text-tertiary': '#9098a8',
    '--color-error-text': '#f87171',
    '--color-border-light': '#2a3240',
    '--color-warning': '#f97316',
    '--color-success': '#4caf72',
    '--color-review': '#a78bfa',
    '--color-accent': '#f5a623',
    '--color-plan': '#e879f9',
    '--color-progress': '#7dd3fc',
  },
  light: {
    '--color-bg': '#ffffff',
    '--color-text-primary': '#16181d',
    '--color-bg-secondary': '#f4f5f7',
    '--color-bg-tertiary': '#f0f1f4',
    '--color-info-text': '#1c5bcc',
    '--color-bg-hover': '#ebedf1',
    '--color-bg-active': '#dcdfe6',
    '--color-text-tertiary': '#596170',
    '--color-error-text': '#b42318',
    '--color-border-light': '#cdd2da',
    '--color-warning': '#a64107',
    '--color-success': '#176f42',
    '--color-review': '#743cdb',
    '--color-accent': '#8f5200',
    '--color-plan': '#a526a3',
    '--color-progress': '#096799',
  },
} as const

const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"'
const FONT_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'
/** `--text-sm` is 0.875rem on a 16 px root: the window sends it in pixels. */
const FONT_SIZE_BASE = '14px'
const RADIUS = '0.5rem'

/** The `theme` message a frame is sent. */
export function visualizationCheckTheme(appearance: VisualizationCheckAppearance) {
  const values = VISUALIZATION_THEME_VALUES[appearance]
  const variables: Record<string, string> = {}
  for (const [publicName, sourceName] of Object.entries(VISUALIZATION_THEME_TOKEN_MAP)) {
    variables[publicName] = values[sourceName]
  }
  variables['--font-sans'] = FONT_SANS
  variables['--font-mono'] = FONT_MONO
  variables['--font-size-base'] = FONT_SIZE_BASE
  variables['--radius'] = RADIUS
  return { colorScheme: appearance, reducedMotion: false, variables }
}
