import type { ESTree, Rule } from '@oxlint/plugins'

/** The globals `navigator` is reachable from as a member. */
const NAVIGATOR_OWNERS = new Set(['window', 'globalThis', 'self'])

function identifierName(node: ESTree.Node) {
  return node.type === 'Identifier' ? node.name : null
}

function staticPropertyName(node: ESTree.MemberExpression) {
  if (!node.computed) return identifierName(node.property)
  return node.property.type === 'Literal' && typeof node.property.value === 'string'
    ? node.property.value
    : null
}

/** `navigator`, `window.navigator`, `globalThis.navigator` or `self.navigator`. */
function isNavigator(node: ESTree.Node) {
  if (identifierName(node) === 'navigator') return true
  if (node.type !== 'MemberExpression') return false
  const owner = identifierName(node.object)
  return owner !== null && NAVIGATOR_OWNERS.has(owner) && staticPropertyName(node) === 'navigator'
}

/** A `{ clipboard }` (or `{ ['clipboard']: alias }`) property in a destructuring pattern. */
function isClipboardProperty(property: ESTree.Node) {
  if (property.type !== 'Property') return false
  if (!property.computed) return identifierName(property.key) === 'clipboard'
  return property.key.type === 'Literal' && property.key.value === 'clipboard'
}

/**
 * The main window's permission handlers grant only media, so Chromium rejects every
 * `navigator.clipboard` read and write with `NotAllowedError` in the app, while a jsdom stub in a
 * component test resolves: Copy branch name failed with "Write permission denied." behind a
 * passing test. Read and write the system clipboard through the desktop bridge
 * (`api.copyToClipboard`, `api.readFromClipboard`, `api.readClipboardImage`); a paste or copy
 * event's own `clipboardData` stays allowed.
 */
export const noBrowserClipboardRule: Rule = {
  meta: {
    type: 'problem',
    messages: {
      noBrowserClipboard:
        'The renderer permission policy denies `navigator.clipboard`, so it rejects in the app. Use the desktop bridge: `api.copyToClipboard`, `api.readFromClipboard` or `api.readClipboardImage`.',
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (staticPropertyName(node) !== 'clipboard' || !isNavigator(node.object)) return
        context.report({ node, messageId: 'noBrowserClipboard' })
      },
      VariableDeclarator(node) {
        const { id, init } = node
        if (id.type !== 'ObjectPattern' || init === null || !isNavigator(init)) return
        const property = id.properties.find(isClipboardProperty)
        if (property === undefined) return
        context.report({ node: property, messageId: 'noBrowserClipboard' })
      },
    }
  },
}
