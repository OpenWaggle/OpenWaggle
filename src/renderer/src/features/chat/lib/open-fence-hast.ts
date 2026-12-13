import type { Root } from 'hast'

/** A safe `language-*` class from a fence's info string, as Markdown renders it. */
const FENCE_LANGUAGE_PATTERN = /^[\w#+.-]+$/u

/**
 * An open fence as Markdown renders it, built without parsing: a `pre` holding a `code` whose
 * text is the fenced lines, without their last line ending, plus the one Markdown adds.
 */
export function openFenceHast(language: string | null, code: string, sourceLines: string | null) {
  const value = code.replace(/\r?\n$/u, '')
  const className =
    language && FENCE_LANGUAGE_PATTERN.test(language) ? [`language-${language}`] : []
  const sourceProperties =
    sourceLines === null ? {} : { dataSourceLines: sourceLines, dataSourceLive: 'true' }
  const root: Root = {
    type: 'root',
    children: [
      {
        type: 'element',
        tagName: 'pre',
        properties: sourceProperties,
        children: [
          {
            type: 'element',
            tagName: 'code',
            properties: className.length > 0 ? { className } : {},
            children: value ? [{ type: 'text', value: `${value}\n` }] : [],
          },
        ],
      },
    ],
  }
  return root
}
