import { describe, expect, it } from 'vitest'
import { registerHighlightLanguages, registerLanguage } from '../highlight-language-list'

describe("highlight.js's core inside the emitted languages module", () => {
  // An alias two languages claim goes to the one registered last: the order is lib/index.js's.
  it('registers each language lib/index.js gave it, in its order, on the core it is handed', () => {
    const haskell = () => ({ name: 'Haskell' })
    const elm = () => ({ name: 'Elm' })
    const bash = () => ({ name: 'Bash' })
    registerLanguage('haskell', haskell)
    registerLanguage('elm', elm)
    registerLanguage('bash', bash)
    const registered: [string, unknown][] = []

    registerHighlightLanguages({
      registerLanguage: (name, language) => {
        registered.push([name, language])
      },
    })

    expect(registered).toEqual([
      ['haskell', haskell],
      ['elm', elm],
      ['bash', bash],
    ])
  })
})
