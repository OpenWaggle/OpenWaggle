import { describe, expect, it } from 'vitest'
import openwagglePlugin from '../openwaggle-plugin.ts'
import { lintWithRule } from './lint-rule.ts'

const RULE_NAME = 'openwaggle/no-browser-clipboard'

function lint(code: string) {
  return lintWithRule(
    openwagglePlugin,
    RULE_NAME,
    code,
    'src/renderer/src/features/example/example-feature.tsx',
  )
}

describe('openwaggle/no-browser-clipboard', () => {
  it.each([
    ['a write', 'void navigator.clipboard.writeText(branch)\n'],
    ['a read', 'const text = await navigator.clipboard.readText()\n'],
    ['an optional read', 'await navigator.clipboard?.read()\n'],
    ['a computed member', "void navigator['clipboard'].writeText(path)\n"],
    ['window.navigator', 'void window.navigator.clipboard.writeText(path)\n'],
    ['globalThis.navigator', 'void globalThis.navigator.clipboard.writeText(path)\n'],
    ['an alias', 'const clipboard = navigator.clipboard\n'],
    ['a destructured member', 'const { clipboard } = navigator\n'],
    ['a renamed destructured member', 'const { clipboard: board } = window.navigator\n'],
    ['a computed destructured member', "const { ['clipboard']: board } = globalThis.navigator\n"],
  ])('reports %s', (_name, code) => {
    const messages = lint(code)
    expect(messages).toHaveLength(1)
    expect(messages.at(0)?.ruleId).toBe(RULE_NAME)
  })

  it('allows the desktop bridge, event clipboard data and other navigator members', () => {
    expect(
      lint(
        [
          "import { api } from '@/shared/lib/ipc'",
          'api.copyToClipboard(branch)',
          'const text = await api.readFromClipboard()',
          "const pasted = event.clipboardData?.getData('text/plain')",
          'const platform = navigator.platform',
          'const clipboard = editor.clipboard',
          'const { platform } = navigator',
          'const { clipboard } = editor',
          '',
        ].join('\n'),
      ),
    ).toHaveLength(0)
  })
})
