import type { InlineVisualizationFrame, PostToHost } from './frame'

const MAX_REPORTED_HEIGHT = 10000

/**
 * Reports the fragment's height to the host when it changed, at most once per animation frame
 * however many mutations and resizes arrive in it. A page that redraws without changing its size
 * posts nothing, so the host is not flooded by pages that observe themselves.
 */
export function sizeReporter(frame: InlineVisualizationFrame, post: PostToHost) {
  let reportedHeight = -1
  const reportSize = () => {
    const body = frame.document.body
    if (!body) return
    const bodyRect = body.getBoundingClientRect()
    let bottom = bodyRect.bottom
    for (const child of body.children) {
      bottom = Math.max(bottom, child.getBoundingClientRect().bottom)
    }
    const height = Math.ceil(Math.min(MAX_REPORTED_HEIGHT, Math.max(0, bottom - bodyRect.top)))
    if (height === reportedHeight) return
    reportedHeight = height
    post('openwaggle:inline-visualization:resize', { height })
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
