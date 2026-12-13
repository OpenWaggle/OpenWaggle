import type { InlineVisualizationFrame } from './frame'

const TOOLTIP_GAP_PX = 6
const VIEWPORT_MARGIN_PX = 5
const HALF = 2

function setDescribedBy(target: Element, id: string, described: boolean) {
  const ids = new Set((target.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean))
  if (described) ids.add(id)
  else ids.delete(id)
  if (ids.size === 0) target.removeAttribute('aria-describedby')
  else target.setAttribute('aria-describedby', Array.from(ids).join(' '))
}

/** Where a tooltip goes beside its target, preferring `data-tooltip-placement`. */
function tooltipPosition(target: Element, targetRect: DOMRect, tooltipRect: DOMRect) {
  const requested = target.getAttribute('data-tooltip-placement') || 'top'
  let left = targetRect.left + (targetRect.width - tooltipRect.width) / HALF
  let top = targetRect.top - tooltipRect.height - TOOLTIP_GAP_PX
  if (requested === 'bottom') top = targetRect.bottom + TOOLTIP_GAP_PX
  if (requested === 'left') {
    left = targetRect.left - tooltipRect.width - TOOLTIP_GAP_PX
    top = targetRect.top + (targetRect.height - tooltipRect.height) / HALF
  }
  if (requested === 'right') {
    left = targetRect.right + TOOLTIP_GAP_PX
    top = targetRect.top + (targetRect.height - tooltipRect.height) / HALF
  }
  return { left, top }
}

function clampToViewport(position: number, size: number, viewport: number) {
  return Math.max(VIEWPORT_MARGIN_PX, Math.min(viewport - size - VIEWPORT_MARGIN_PX, position))
}

/**
 * Shows `[data-tooltip]` labels on hover, focus and touch, as an `.tooltip` element the target is
 * described by. Returns what hides the open one, for Escape.
 */
export function installTooltips(frame: InlineVisualizationFrame) {
  const { document } = frame
  let tooltip: HTMLDivElement | null = null
  let tooltipTarget: Element | null = null
  let lastPointerWasTouch = false
  let pinnedByTouch = false
  const tooltipTargetOf = (event: Event) =>
    event.target instanceof frame.Element ? event.target.closest('[data-tooltip]') : null
  const leftTarget = (target: Element, event: PointerEvent) =>
    !(event.relatedTarget instanceof frame.Node) || !target.contains(event.relatedTarget)
  const hideTooltip = () => {
    if (tooltipTarget && tooltip) setDescribedBy(tooltipTarget, tooltip.id, false)
    tooltip?.remove()
    tooltip = null
    tooltipTarget = null
    pinnedByTouch = false
  }
  const showTooltip = (target: Element) => {
    const label = target.getAttribute('data-tooltip')
    if (!target.isConnected || !label) return
    hideTooltip()
    const id = `openwaggle-tooltip-${frame.crypto.randomUUID()}`
    const element = document.createElement('div')
    element.id = id
    element.className = 'tooltip'
    element.setAttribute('role', 'tooltip')
    element.textContent = label
    document.body?.append(element)
    tooltip = element
    setDescribedBy(target, id, true)
    tooltipTarget = target
    const tooltipRect = element.getBoundingClientRect()
    const { left, top } = tooltipPosition(target, target.getBoundingClientRect(), tooltipRect)
    element.style.left = `${clampToViewport(left, tooltipRect.width, frame.innerWidth)}px`
    element.style.top = `${clampToViewport(top, tooltipRect.height, frame.innerHeight)}px`
  }
  document.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return
    const target = tooltipTargetOf(event)
    if (target && leftTarget(target, event)) showTooltip(target)
  })
  document.addEventListener('pointerout', (event) => {
    if (!pinnedByTouch && tooltipTarget && leftTarget(tooltipTarget, event)) hideTooltip()
  })
  document.addEventListener('focusin', (event) => {
    const target = tooltipTargetOf(event)
    if (target) showTooltip(target)
  })
  document.addEventListener('focusout', hideTooltip)
  document.addEventListener('pointerdown', (event) => {
    lastPointerWasTouch = event.pointerType === 'touch'
  })
  document.addEventListener('pointercancel', () => {
    lastPointerWasTouch = false
  })
  document.addEventListener('click', (event) => {
    const isTouch = ('pointerType' in event && event.pointerType === 'touch') || lastPointerWasTouch
    lastPointerWasTouch = false
    if (!isTouch || event.detail === 0) return
    const target = tooltipTargetOf(event)
    if (!target || (pinnedByTouch && tooltipTarget === target)) {
      if (pinnedByTouch) hideTooltip()
      return
    }
    showTooltip(target)
    pinnedByTouch = tooltipTarget === target
    frame.setTimeout(() => {
      if (tooltipTarget === target && !target.isConnected) hideTooltip()
    }, 0)
  })
  return hideTooltip
}
