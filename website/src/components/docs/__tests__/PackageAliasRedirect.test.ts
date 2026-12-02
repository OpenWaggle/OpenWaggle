import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { type ESTree, parseSync, Visitor } from 'vite'
import { describe, expect, it } from 'vitest'
import PackageAliasRedirect from '../PackageAliasRedirect.astro'

async function renderRedirect(destination: string, title: string) {
  const container = await AstroContainer.create()
  return container.renderToString(PackageAliasRedirect, {
    props: { destination: new URL(destination), title },
  })
}

/** `window.location.search` for a static member chain, `?` for anything else. */
function dottedName(node: ESTree.Expression): string {
  if (node.type === 'Identifier') return node.name
  if (node.type === 'MemberExpression' && !node.computed) {
    return `${dottedName(node.object)}.${node.property.name}`
  }
  return '?'
}

/** The operands of a `+` chain, in order. */
function concatenated(node: ESTree.Expression): string[] {
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return [...concatenated(node.left), ...concatenated(node.right)]
  }
  return [dottedName(node)]
}

/**
 * Reads the inline redirect script without running it: the string bound to `targetPath`, and what
 * each `window.location.replace` call concatenates.
 */
function inlineRedirect(html: string) {
  const script = /<script\b[^>]*>([\s\S]*?)<\/script>/u.exec(html)?.[1]
  if (script === undefined) throw new Error('Missing immediate alias redirect script')
  const { program, errors } = parseSync('alias-redirect.js', script)
  expect(errors).toEqual([])
  const targetPaths: string[] = []
  const replacements: string[][] = []
  new Visitor({
    VariableDeclarator(node) {
      if (node.id.type !== 'Identifier' || node.id.name !== 'targetPath') return
      if (node.init?.type === 'Literal' && typeof node.init.value === 'string') {
        targetPaths.push(node.init.value)
      }
    },
    CallExpression(node) {
      if (dottedName(node.callee) !== 'window.location.replace') return
      replacements.push(
        node.arguments.flatMap((argument) =>
          argument.type === 'SpreadElement' ? ['...'] : concatenated(argument),
        ),
      )
    },
  }).visit(program)
  return { targetPaths, replacements }
}

describe('package alias redirect', () => {
  it('replaces the location with the destination path on the current host, keeping the query and fragment', async () => {
    const html = await renderRedirect(
      'https://openwaggle.ai/docs/packages/extension-react/0.1/',
      'Extension React',
    )

    expect(inlineRedirect(html)).toEqual({
      targetPaths: ['/docs/packages/extension-react/0.1/'],
      // A meta refresh drops the fragment, so the script appends both before replacing.
      replacements: [['targetPath', 'window.location.search', 'window.location.hash']],
    })
    expect(html).toMatch(
      /<noscript>\s*<meta http-equiv="refresh" content="0;url=\/docs\/packages\/extension-react\/0\.1\/"\s*\/?>\s*<\/noscript>/,
    )
  })

  it('redirects immediately on the current host with a canonical URL and fallback link', async () => {
    const html = await renderRedirect(
      'https://openwaggle.ai/docs/packages/extension-sdk/0.1/',
      'Extension SDK',
    )

    expect(html).toContain('http-equiv="refresh" content="0;url=/docs/packages/extension-sdk/0.1/"')
    expect(html).toContain(
      'rel="canonical" href="https://openwaggle.ai/docs/packages/extension-sdk/0.1/"',
    )
    expect(html).toContain('name="robots" content="noindex"')
    expect(html).toContain(
      '<a href="/docs/packages/extension-sdk/0.1/">Continue to Extension SDK</a>',
    )
  })
})
