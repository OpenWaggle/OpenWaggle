import { describe, expect, it } from 'vitest'
import { collectSyntaxRenderingViolations } from '../standards/syntax-rendering'

describe('Shiki construction outside the syntax infrastructure', () => {
  it('keeps every Shiki highlighter or primitive inside the shared syntax infrastructure', () => {
    for (const construct of [
      'createHighlighterCore',
      'createShikiPrimitive',
      'createShikiPrimitiveAsync',
    ]) {
      expect(
        collectSyntaxRenderingViolations(
          'src/renderer/src/features/chat/components/CodePreview.tsx',
          `const shiki = await ${construct}({ langs: [], themes: [] })`,
        ),
      ).toHaveLength(1)
      expect(
        collectSyntaxRenderingViolations(
          'src/renderer/src/shared/lib/syntax/syntax.worker.ts',
          `const shiki = await ${construct}({ langs: [], themes: [] })`,
        ),
      ).toEqual([])
    }
  })
})
