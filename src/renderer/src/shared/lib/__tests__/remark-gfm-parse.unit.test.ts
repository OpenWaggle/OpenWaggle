import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { describe, expect, it } from 'vitest'
import { remarkGfmParse } from '../remark-gfm-parse'

interface MarkdownNode {
  readonly type: string
  readonly url?: string
  readonly checked?: boolean | null
  readonly align?: readonly (string | null)[]
  readonly children?: readonly MarkdownNode[]
}

const processor = unified().use(remarkParse).use(remarkGfmParse)

function nodes(markdown: string) {
  const found: MarkdownNode[] = []
  const visit = (node: MarkdownNode) => {
    found.push(node)
    for (const child of node.children ?? []) visit(child)
  }
  visit(processor.runSync(processor.parse(markdown)))
  return found
}

describe('remarkGfmParse', () => {
  it('parses tables with their column alignment', () => {
    const table = nodes('| Name | Count |\n| :--- | ---: |\n| a | 1 |').find(
      (node) => node.type === 'table',
    )
    expect(table?.align).toEqual(['left', 'right'])
    expect(table?.children).toHaveLength(2)
  })

  it('parses task lists, strikethrough and autolink literals', () => {
    const found = nodes('- [x] done\n- [ ] open\n\n~~gone~~ see www.example.com')
    expect(found.filter((node) => node.type === 'listItem').map((node) => node.checked)).toEqual([
      true,
      false,
    ])
    expect(found.some((node) => node.type === 'delete')).toBe(true)
    expect(found.find((node) => node.type === 'link')?.url).toBe('http://www.example.com')
  })

  it('parses footnotes', () => {
    const types = nodes('Claim.[^1]\n\n[^1]: Source.').map((node) => node.type)
    expect(types).toContain('footnoteReference')
    expect(types).toContain('footnoteDefinition')
  })

  it('leaves GFM syntax as text without the plugin', () => {
    const plain = unified().use(remarkParse)
    const tree: MarkdownNode = plain.runSync(plain.parse('~~gone~~'))
    expect(JSON.stringify(tree)).not.toContain('"delete"')
  })

  it('keeps the extensions other plugins registered', () => {
    const earlier = { micromark: {}, fromMarkdown: {} }
    const combined = unified()
      .use(remarkParse)
      .data('micromarkExtensions', [earlier.micromark])
      .data('fromMarkdownExtensions', [earlier.fromMarkdown])
      .use(remarkGfmParse)
    combined.freeze()
    expect(combined.data().micromarkExtensions?.[0]).toBe(earlier.micromark)
    expect(combined.data().micromarkExtensions).toHaveLength(2)
    expect(combined.data().fromMarkdownExtensions?.[0]).toBe(earlier.fromMarkdown)
    expect(combined.data().fromMarkdownExtensions).toHaveLength(2)
  })
})
