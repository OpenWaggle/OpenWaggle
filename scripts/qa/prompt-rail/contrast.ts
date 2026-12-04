import type { Page } from '@playwright/test'

/** The contrast of the rail's markers as the app really paints them, against what is under them. */

const CHANNEL_MAX = 255
const S_RGB_BREAKPOINT = 0.04045
const S_RGB_SLOPE = 12.92
const S_RGB_OFFSET = 0.055
const S_RGB_EXPONENT = 1.055
const S_RGB_GAMMA = 2.4
const LUMA = [0.2126, 0.7152, 0.0722] as const
const LUMINANCE_OFFSET = 0.05
const RGB_PATTERN = /rgba?\(\s*(?<red>[\d.]+)[,\s]+(?<green>[\d.]+)[,\s]+(?<blue>[\d.]+)/

type Rgb = readonly [number, number, number]

function parseRgb(value: string) {
  const groups = RGB_PATTERN.exec(value)?.groups
  if (!groups) throw new Error(`Not an rgb colour: ${value}`)
  const channels: Rgb = [Number(groups.red), Number(groups.green), Number(groups.blue)]
  return channels
}

function luminance(colour: Rgb) {
  return colour.reduce((sum, channel, index) => {
    const normalized = channel / CHANNEL_MAX
    const linear =
      normalized <= S_RGB_BREAKPOINT
        ? normalized / S_RGB_SLOPE
        : ((normalized + S_RGB_OFFSET) / S_RGB_EXPONENT) ** S_RGB_GAMMA
    return sum + linear * (LUMA[index] ?? 0)
  }, 0)
}

function contrast(first: Rgb, second: Rgb) {
  const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b)
  return ((lighter ?? 0) + LUMINANCE_OFFSET) / ((darker ?? 0) + LUMINANCE_OFFSET)
}

/** The painted style of marker `index`: its line's colour and opacity, and the surface under it. */
function markerPaint(page: Page, index: number) {
  return page.evaluate((markerIndex) => {
    const marker = document.querySelector('.prompt-rail-list')?.children[markerIndex]
    if (!marker) throw new Error(`The rail has no marker ${String(markerIndex)}.`)
    const line = getComputedStyle(marker, '::before')
    let surface = 'rgb(0, 0, 0)'
    for (let node: Element | null = marker; node; node = node.parentElement) {
      const background = getComputedStyle(node).backgroundColor
      if (background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') {
        surface = background
        break
      }
    }
    return { colour: line.backgroundColor, opacity: Number(line.opacity), surface }
  }, index)
}

/** Marker `index`'s contrast with the surface it is drawn on, opacity included. */
export async function markerContrast(page: Page, index: number) {
  const paint = await markerPaint(page, index)
  const surface = parseRgb(paint.surface)
  const colour = parseRgb(paint.colour)
  const [red, green, blue] = colour.map(
    (channel, index) => paint.opacity * channel + (1 - paint.opacity) * (surface[index] ?? 0),
  )
  const blended: Rgb = [red ?? 0, green ?? 0, blue ?? 0]
  return { ...paint, ratio: contrast(blended, surface) }
}
