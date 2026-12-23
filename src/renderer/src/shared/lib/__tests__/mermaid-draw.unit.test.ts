import { describe, expect, it } from 'vitest'
import { mermaidDiagramKind } from '../mermaid-draw'

describe('mermaidDiagramKind', () => {
  it.each([
    ['flowchart TD\n  A --> B', 'flowchart'],
    ['%% alt: Steps\nsequenceDiagram\n  A->>B: hi', 'sequenceDiagram'],
    ['---\ntitle: Plan\n---\nflowchart LR;\n  A --> B', 'flowchart'],
    ['graph TD; A-->B', 'graph'],
    ['', ''],
  ])('reads the diagram kind of %j as %j', (source, kind) => {
    expect(mermaidDiagramKind(source)).toBe(kind)
  })
})
