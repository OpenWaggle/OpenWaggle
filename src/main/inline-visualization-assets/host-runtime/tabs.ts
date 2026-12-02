import type { InlineVisualizationFrame } from './frame'

const TAB_SELECTOR = '.nav[role="tablist"] [role="tab"]'
const DISABLED_TAB_SELECTOR = ':disabled,[aria-disabled="true"]'

/** The tab a key moves to, from the current tab's index among `count` enabled tabs. */
const nextTab = (current: number, count: number) => (current + 1) % count
const previousTab = (current: number, count: number) => (current + count - 1) % count
const NEXT_TAB_BY_KEY = new Map<unknown, (current: number, count: number) => number>([
  ['ArrowRight', nextTab],
  ['ArrowDown', nextTab],
  ['ArrowLeft', previousTab],
  ['ArrowUp', previousTab],
  ['Home', () => 0],
  ['End', (_current, count) => count - 1],
])

/**
 * The accessible tabs the visualize skill documents: `.nav[role="tablist"]` buttons with
 * `aria-controls`, switched by click and by arrow, Home and End keys. The host runtime and the
 * skill's standalone kit (adapters/pi/visualize-skill/kit) both install them.
 */
export function installTabs(
  frame: Pick<InlineVisualizationFrame, 'document' | 'Element'>,
  scheduleSizeReport: () => void,
) {
  const { document } = frame
  const selectTab = (selected: Element) => {
    const tabList = selected.closest('[role="tablist"]')
    if (!tabList) return
    const panelId = selected.getAttribute('aria-controls')
    for (const tab of tabList.querySelectorAll('[role="tab"]')) {
      const active = tab === selected
      tab.classList.toggle('active', active)
      tab.setAttribute('aria-selected', String(active))
      const controlledId = tab.getAttribute('aria-controls')
      const panel = controlledId ? document.getElementById(controlledId) : null
      if (!panel) continue
      panel.hidden = controlledId !== panelId
      if (!panel.hidden && selected.id) panel.setAttribute('aria-labelledby', selected.id)
    }
    scheduleSizeReport()
  }
  const handleTabInteraction = (event: Event) => {
    const tab =
      event.target instanceof frame.Element ? event.target.closest<HTMLElement>(TAB_SELECTOR) : null
    if (event.defaultPrevented || !tab || tab.matches(DISABLED_TAB_SELECTOR)) return
    if (event.type === 'click') {
      selectTab(tab)
      return
    }
    const tabList = tab.closest('[role="tablist"]')
    if (!tabList) return
    const tabs = Array.from(tabList.querySelectorAll<HTMLElement>('[role="tab"]')).filter(
      (candidate) => !candidate.matches(DISABLED_TAB_SELECTOR),
    )
    const nextIndex = NEXT_TAB_BY_KEY.get('key' in event ? event.key : undefined)
    if (!nextIndex) return
    event.preventDefault()
    const next = tabs[nextIndex(tabs.indexOf(tab), tabs.length)]
    next?.focus()
    if (next) selectTab(next)
  }
  document.addEventListener('click', handleTabInteraction)
  document.addEventListener('keydown', handleTabInteraction)
  return {
    /** Selects each tab list's initial tab, once the tabs are parsed. */
    initializeTabs: () => {
      for (const tabList of document.querySelectorAll('.nav[role="tablist"]')) {
        const selected =
          tabList.querySelector('[role="tab"][aria-selected="true"]') ??
          tabList.querySelector('[role="tab"].active') ??
          tabList.querySelector('[role="tab"]')
        if (selected) selectTab(selected)
      }
    },
    removeTabListeners: () => {
      document.removeEventListener('click', handleTabInteraction)
      document.removeEventListener('keydown', handleTabInteraction)
    },
  }
}
