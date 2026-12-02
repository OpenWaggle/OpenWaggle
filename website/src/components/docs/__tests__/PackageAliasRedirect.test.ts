import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it } from 'vitest'
import PackageAliasRedirect from '../PackageAliasRedirect.astro'

async function renderRedirect(destination: string, title: string) {
  const container = await AstroContainer.create()
  return container.renderToString(PackageAliasRedirect, {
    props: { destination: new URL(destination), title },
  })
}

describe('package alias redirect page', () => {
  it('hands the destination path to the bundled redirect script as data', async () => {
    const html = await renderRedirect(
      'https://openwaggle.ai/docs/packages/extension-react/0.1/',
      'Extension React',
    )

    expect(html).toContain('data-package-alias-target="/docs/packages/extension-react/0.1/"')
    // The redirect is this component's own processed script, which imports
    // package-alias-redirect.ts; `astro build` bundles it into the page as one inline module.
    const scripts = html.match(/<script\b[^>]*>/gu) ?? []
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).toContain('type="module"')
    expect(scripts[0]).toMatch(
      /src="[^"]*\/PackageAliasRedirect\.astro\?astro&type=script&index=0&lang\.ts"/u,
    )
  })

  it('keeps a canonical URL, a zero-delay noscript refresh and a fallback link', async () => {
    const html = await renderRedirect(
      'https://openwaggle.ai/docs/packages/extension-sdk/0.1/',
      'Extension SDK',
    )

    expect(html).toMatch(
      /<noscript>\s*<meta http-equiv="refresh" content="0;url=\/docs\/packages\/extension-sdk\/0\.1\/"\s*\/?>\s*<\/noscript>/,
    )
    expect(html).toContain(
      'rel="canonical" href="https://openwaggle.ai/docs/packages/extension-sdk/0.1/"',
    )
    expect(html).toContain('name="robots" content="noindex"')
    expect(html).toContain(
      '<a href="/docs/packages/extension-sdk/0.1/">Continue to Extension SDK</a>',
    )
  })
})
