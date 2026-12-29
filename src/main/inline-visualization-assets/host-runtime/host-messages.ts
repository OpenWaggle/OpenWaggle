import type { InlineVisualizationFrame, PostToHost } from './frame'

const THEME_VARIABLE_NAME = /^--[a-z0-9-]+$/

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function field(value: object, name: string) {
  const fieldValue: unknown = Reflect.get(value, name)
  return fieldValue
}

function applyTheme(
  frame: InlineVisualizationFrame,
  theme: unknown,
  setHostReducedMotion: (reduced: boolean) => void,
) {
  if (!isObject(theme)) return
  const root = frame.document.documentElement
  const colorScheme = field(theme, 'colorScheme')
  if (colorScheme === 'dark' || colorScheme === 'light') {
    root.style.colorScheme = colorScheme
    root.dataset.theme = colorScheme
  }
  const reducedMotion = field(theme, 'reducedMotion') === true
  setHostReducedMotion(reducedMotion)
  if (reducedMotion) root.dataset.motion = 'reduced'
  else delete root.dataset.motion
  const variables = field(theme, 'variables')
  if (!isObject(variables)) return
  for (const [name, value] of Object.entries(variables)) {
    if (THEME_VARIABLE_NAME.test(name) && typeof value === 'string') {
      root.style.setProperty(name, value)
    }
  }
}

/** Follow-ups waiting for the host's answer, by request id. */
export type PendingFollowUps = Map<string, (accepted: boolean) => void>

/**
 * Answers the host's trusted messages: a health check, a theme, and a follow-up's result. A message
 * a fragment dispatches itself is not trusted, and one from any window but the parent is ignored.
 */
export function listenToHost(
  frame: InlineVisualizationFrame,
  options: {
    readonly post: PostToHost
    readonly pendingFollowUps: PendingFollowUps
    readonly setHostReducedMotion: (reduced: boolean) => void
  },
) {
  frame.addEventListener('message', (event) => {
    if (!event.isTrusted || event.source !== frame.parent) return
    const data: unknown = event.data
    if (!isObject(data)) return
    const type = field(data, 'type')
    if (type === 'openwaggle:inline-visualization:health-check') {
      // Not `ready`: that means the page parsed, and a page waiting on a slow script answers too.
      options.post('openwaggle:inline-visualization:pong')
      return
    }
    if (type === 'openwaggle:inline-visualization:theme') {
      applyTheme(frame, field(data, 'theme'), options.setHostReducedMotion)
      return
    }
    if (type !== 'openwaggle:inline-visualization:follow-up-result') return
    const requestId = field(data, 'requestId')
    if (typeof requestId !== 'string') return
    const resolve = options.pendingFollowUps.get(requestId)
    if (!resolve) return
    options.pendingFollowUps.delete(requestId)
    resolve(field(data, 'accepted') === true)
  })
}
