import { installTabs } from '../../../../inline-visualization-assets/host-runtime/tabs'
import { KitTooltips } from './kit-tooltips'

/**
 * The visualize skill's standalone kit: what a fragment rendered outside OpenWaggle
 * (scripts/render.py) gets in place of the host runtime. It runs after the fragment and after
 * Lucide's script element: tooltips, tabs, and the first Lucide icon pass.
 */

const LUCIDE_ICON_SIZE_PX = 16

new KitTooltips().install()

const { initializeTabs, removeTabListeners } = installTabs(window, () => undefined)
initializeTabs()
window.addEventListener('pagehide', removeTabListeners, { once: true })

interface LucideGlobal {
  readonly createIcons: (options: unknown) => unknown
}

function isLucideGlobal(value: unknown): value is LucideGlobal {
  return (
    typeof value === 'object' &&
    value !== null &&
    'createIcons' in value &&
    typeof value.createIcons === 'function'
  )
}

const initializeLucide = () => {
  const lucide: unknown = Reflect.get(globalThis, 'lucide')
  if (isLucideGlobal(lucide)) {
    lucide.createIcons({ attrs: { width: LUCIDE_ICON_SIZE_PX, height: LUCIDE_ICON_SIZE_PX } })
  }
}
if (Reflect.get(globalThis, 'lucide') == null) {
  document
    .getElementById('codex-visualization-lucide')
    ?.addEventListener('load', initializeLucide, { once: true })
} else {
  initializeLucide()
}
