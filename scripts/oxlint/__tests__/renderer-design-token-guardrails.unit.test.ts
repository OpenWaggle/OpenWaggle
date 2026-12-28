import { describe, expect, it } from 'vitest'
import openwagglePlugin from '../openwaggle-plugin.ts'
import { lintWithRule } from './lint-rule.ts'
import { repositoryRelativeRendererFilename } from '../rules/renderer-design-token-guardrails.ts'

const RULE_NAME = 'openwaggle/renderer-design-token-guardrails'
const FILENAME = 'src/renderer/src/features/chat/components/Example.tsx'

function lint(code: string, filename = FILENAME, exemptFiles: readonly string[] = []) {
  return lintWithRule(openwagglePlugin, RULE_NAME, code, filename, [
    { exemptFiles: [...exemptFiles] },
  ])
}

describe('renderer design-token guardrails', () => {
  it('allows standard utilities and semantic color roles', () => {
    const messages = lint(
      `const classes = 'text-sm p-2 h-8 rounded-md bg-bg text-neutral border-border'`,
    )

    expect(messages).toHaveLength(0)
  })

  it('reports arbitrary values in snapped utility families and CSS properties', () => {
    const messages = lint(
      `const classes = 'hover:text-[13px] -mt-[5px] !-scroll-mt-[7px] min-h-[90vh] rounded-tl-[5px] [width:17px]'`,
    )

    expect(messages).toHaveLength(6)
    expect(messages.every((message) => message.message.includes('Tailwind v4 standard'))).toBe(true)
  })

  it('allows arbitrary values outside the snapped families', () => {
    const messages = lint(
      `const classes = "grid-cols-[1fr_2fr] content-[''] bg-[color-mix(in_oklab,var(--color-bg),transparent)]"`,
    )

    expect(messages).toHaveLength(0)
  })

  it('reports raw hex in JSX, plain values, and template elements', () => {
    const messages = lint(
      'const color = "#fff"\nconst style = { color: "#11223344" }\nconst view = <div className="bg-[#ABCDEF]" />\nconst template = `text-[#1234]`',
    )

    expect(messages.filter((message) => message.message.includes('raw color'))).toHaveLength(4)
  })

  it('does not report comments as raw colors', () => {
    const messages = lint('// Legacy example: #fff\nconst value = 1')

    expect(messages).toHaveLength(0)
  })

  it('allows standalone numeric references without allowing numeric utility colors', () => {
    const testFilename = 'src/renderer/src/features/chat/components/Example.component.test.tsx'
    const messages = lint(`const issueLabel = '#113'\nconst classes = 'bg-[#113]'`, testFilename)

    expect(messages).toHaveLength(1)
    expect(messages.at(0)?.message).toContain('raw color')
    expect(lint(`const color = '#113'`)).toHaveLength(1)
  })

  it('reports Tailwind palette colors through variants and opacity modifiers', () => {
    const messages = lint(
      `const classes = 'hover:bg-red-500 dark:text-amber-300 border-t-zinc-400/60 ring-white/40 from-violet-500/20'`,
    )

    expect(messages).toHaveLength(5)
    expect(messages.every((message) => message.message.includes('semantic color role'))).toBe(true)
  })

  it('distinguishes the semantic neutral role from the Tailwind neutral palette', () => {
    expect(lint(`const classes = 'text-neutral'`)).toHaveLength(0)
    expect(lint(`const classes = 'text-neutral-500'`)).toHaveLength(1)
  })

  it('suppresses known violating files and reports stale exemptions', () => {
    expect(lint(`const classes = 'text-[13px]'`, FILENAME, [FILENAME])).toHaveLength(0)

    const staleMessages = lint(`const classes = 'text-sm'`, FILENAME, [FILENAME])
    expect(staleMessages).toHaveLength(1)
    expect(staleMessages.at(0)?.message).toContain('no longer violates')
  })

  it('normalizes absolute and Windows renderer filenames for exemptions', () => {
    const posixFilename = `/repo/${FILENAME}`
    const windowsFilename = `C:\\repo\\${FILENAME.replaceAll('/', '\\')}`

    expect(repositoryRelativeRendererFilename(posixFilename)).toBe(FILENAME)
    expect(repositoryRelativeRendererFilename(windowsFilename)).toBe(FILENAME)
  })

  it('reports undefined Tailwind text scale tokens in JSX, cn(), and class strings', () => {
    const messages = lint(
      [
        `const view = <span className="px-1.5 text-2xs text-text-muted" />`,
        `const badge = cn('rounded', active && 'text-3xs')`,
        `const labelClass = 'font-mono text-xxs'`,
        `const pill = 'shrink-0 rounded-sm border px-1 text-2xs'`,
        `const joined = <div className={['text-2xs', 'flex'].filter(Boolean).join(' ')} />`,
        `const concatted = <div className={['flex'].concat('text-2xs').join(' ')} />`,
      ].join('\n'),
    )

    expect(messages).toHaveLength(6)
    expect(
      messages.every((message) => message.message.includes('Undefined Tailwind utility')),
    ).toBe(true)
  })

  it('reports undefined theme color tokens in text-*, bg-*, and border-* utilities', () => {
    const messages = lint(
      [
        `const a = <div className="text-muted text-primary bg-surface border-subtle" />`,
        `const b = <div className="hover:bg-card-ghost/10 border-t-surface/50" />`,
        `const c = cn({ 'text-status-error': hasError })`,
      ].join('\n'),
    )

    expect(messages).toHaveLength(7)
    expect(
      messages.every((message) => message.message.includes('Undefined Tailwind utility')),
    ).toBe(true)
  })

  it('allows declared theme tokens, opacity modifiers, and Tailwind v4 built-in utilities', () => {
    const messages = lint(
      [
        `const view = (`,
        `  <div className="text-xs text-sm text-2xl text-3xl text-9xl text-left text-center text-right text-justify text-start text-end text-wrap text-nowrap text-balance text-pretty text-ellipsis text-clip text-inherit text-current text-transparent text-text-muted text-text-primary/80 text-xs/5" />`,
        `)`,
        `const surfaces = (`,
        `  <div className="bg-bg bg-bg-secondary bg-accent-fill/10 bg-bg-secondary/[0.5] bg-transparent bg-current bg-inherit bg-none bg-gradient-to-t bg-linear-to-r bg-radial bg-conic bg-clip-text bg-origin-border bg-cover bg-contain bg-auto bg-center bg-no-repeat bg-repeat-x bg-fixed bg-local bg-scroll bg-size-(--preview-grid-size)" />`,
        `)`,
        `const borders = (`,
        `  <div className="border border-0 border-2 border-4 border-8 border-x border-y border-t border-r border-b border-l border-s border-e border-t-2 border-b-0 border-solid border-dashed border-dotted border-double border-hidden border-none border-collapse border-separate border-spacing-1 border-transparent border-current border-inherit border-border border-border-light border-accent/30 border-t-accent" />`,
        `)`,
      ].join('\n'),
    )

    expect(messages).toHaveLength(0)
  })

  it('skips non-class strings, prose, IDs, comparisons, and partial template prefixes', () => {
    const messages = lint(
      [
        `const view = <div data-testid="text-preview" aria-label="text-only mode" title="border-subtle" />`,
        `const options = { box: 'border-box' }`,
        `const prose = 'Switch to text-only mode for large files.'`,
        `const mode: 'text-only' | 'rich' = 'text-only'`,
        `const dynamic = <div className={\`flex text-\${size} bg-\${tone}/10\`} />`,
        `const conditional = cn(mode === 'text-only' && 'text-xs', mode === 'bg-surface' ? 'bg-bg' : 'bg-bg-secondary')`,
        `element.style.boxSizing = 'border-box'`,
        `const streamId = \`bg-stream-\${Date.now()}\``,
        `const modes = ['rich'].concat('text-only')`,
      ].join('\n'),
    )

    expect(messages).toHaveLength(0)
  })
})
