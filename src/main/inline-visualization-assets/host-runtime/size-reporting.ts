import type { InlineVisualizationFrame, PostToHost } from './frame'

const MAX_REPORTED_HEIGHT = 10000

/**
 * Reports the fragment's height to the host, at most once per animation frame however many
 * mutations and resizes arrive in it.
 */
export function sizeReporter(frame: InlineVisualizationFrame, post: PostToHost) {
  const reportSize = () => {
    const body = frame.document.body
    if (!body) return
    const bodyRect = body.getBoundingClientRect()
    let bottom = bodyRect.bottom
    for (const child of body.children) {
      bottom = Math.max(bottom, child.getBoundingClientRect().bottom)
    }
    const height = Math.min(MAX_REPORTED_HEIGHT, Math.max(0, bottom - bodyRect.top))
    post('openwaggle:inline-visualization:resize', { height: Math.ceil(height) })
  }
  const requestFrame = frame.requestAnimationFrame
  let scheduled = false
  const scheduleSizeReport = () => {
    if (scheduled) return
    scheduled = true
    requestFrame(() => {
      scheduled = false
      reportSize()
    })
  }
  return { reportSize, scheduleSizeReport }
}
