import type { JsonValue, OpenWaggleExtensionMountContext } from '@openwaggle/extension-sdk'

function element<TTag extends keyof HTMLElementTagNameMap>(tagName: TTag, text?: string) {
  const node = document.createElement(tagName)
  if (text) node.textContent = text
  return node
}

function isJsonObject(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A payload field as the dialog shows it, or `unavailable` when the host did not send it. */
function payloadText(value: JsonValue | undefined) {
  if (value === undefined || value === null) return 'unavailable'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function firstProjectPath(value: JsonValue | undefined) {
  return Array.isArray(value) ? value[0] : undefined
}

export function mount(context: OpenWaggleExtensionMountContext) {
  const payload = isJsonObject(context.surface.payload) ? context.surface.payload : {}
  const section = element('section')
  section.append(
    element('h2', 'Session Summary context'),
    element('p', `Surface: ${payloadText(payload.surface)}`),
    element('p', `Session: ${payloadText(payload.sessionId)}`),
    element('p', `Project: ${payloadText(firstProjectPath(payload.projectPaths))}`),
    element('p', `Messages: ${payloadText(payload.messageCount)}`),
  )
  context.root.replaceChildren(section)
}
