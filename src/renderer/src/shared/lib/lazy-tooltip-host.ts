import { type ComponentType, lazy } from 'react'
import { createRendererLogger } from './logger'

const logger = createRendererLogger('tooltip')

/**
 * The window's tooltip, loaded after the first paint, which needs none. When its chunk does not
 * load, the window works on with the browser's own tooltips instead of showing the error screen.
 */
export function lazyTooltipHost(load: () => Promise<ComponentType>) {
  return lazy(async () => {
    try {
      return { default: await load() }
    } catch (error) {
      logger.error('Could not load the tooltip', { error: String(error) })
      return { default: () => null }
    }
  })
}
