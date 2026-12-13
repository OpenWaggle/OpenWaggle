// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { attributionFor } from '../element-picker-attribution'

function element(html: string) {
  document.body.innerHTML = html
  const target = document.querySelector('[data-target]')
  if (!target) throw new Error('The fixture has no [data-target] element.')
  return target
}

function SaveButton() {
  return null
}

describe('element picker attribution', () => {
  it.each([
    [
      'a source file and position on the element',
      '<button data-target data-component="SaveButton" data-source-file="src/save.tsx" data-source-line="12" data-source-column="4"></button>',
      { componentName: 'SaveButton', fileName: 'src/save.tsx', lineNumber: 12, columnNumber: 4 },
    ],
    [
      'a file:line:column source on an ancestor',
      '<section data-loc="src/panel.tsx:30:2"><span data-target></span></section>',
      { componentName: null, fileName: 'src/panel.tsx', lineNumber: 30, columnNumber: 2 },
    ],
  ])('reads %s', (_name, html, expected) => {
    const { componentName, ...frame } = expected
    const source = { functionName: componentName, ...frame }

    expect(attributionFor(element(html))).toEqual({ componentName, source, stack: [source] })
  })

  it('walks React fibers for the component name and debug source, ignoring repeated frames', () => {
    const target = element('<button data-target></button>')
    const debugSource = { fileName: 'src/save.tsx', lineNumber: 7, columnNumber: 3 }
    const parentOwner = { type: SaveButton, _debugSource: debugSource }
    const owner = { type: SaveButton, _debugSource: debugSource, _debugOwner: parentOwner }
    const fiber = { type: 'button', _debugSource: debugSource, _debugOwner: owner }
    Object.defineProperty(target, '__reactFiber$test', { value: fiber, enumerable: false })

    const frame = { functionName: 'SaveButton', ...debugSource }
    expect(attributionFor(target)).toEqual({
      componentName: 'SaveButton',
      source: { ...frame, functionName: null },
      stack: [{ ...frame, functionName: null }, frame],
    })
  })

  it('parses a React 19 debug stack when there is no debug source', () => {
    const target = element('<button data-target></button>')
    const stack =
      'Error: react-stack-top-frame\n    at SaveButton (http://localhost/src/save.tsx:9:5)'
    Object.defineProperty(target, '__reactFiber$test', {
      value: { type: { displayName: 'Memo(SaveButton)' }, _debugStack: { stack } },
    })

    expect(attributionFor(target)).toEqual({
      componentName: 'Memo(SaveButton)',
      source: {
        functionName: 'SaveButton',
        fileName: 'http://localhost/src/save.tsx',
        lineNumber: 9,
        columnNumber: 5,
      },
      stack: [
        {
          functionName: 'SaveButton',
          fileName: 'http://localhost/src/save.tsx',
          lineNumber: 9,
          columnNumber: 5,
        },
      ],
    })
  })
})
