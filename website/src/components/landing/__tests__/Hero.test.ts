import { experimental_AstroContainer as AstroContainer } from 'astro/container'
import { describe, expect, it } from 'vitest'
import { openingTag } from '@/test/html'
import Hero from '../Hero.astro'

/** The hero's markup without Astro's scoped-style attributes, which vary by component. */
async function heroHtml() {
  const container = await AstroContainer.create()
  const html = await container.renderToString(Hero)
  return html.replace(/ data-astro-cid-[a-z0-9]+(?:="true")?/gu, '')
}

describe('landing hero', () => {
  it('shows the logo mark and the existing wordmark asset', async () => {
    const container = await AstroContainer.create()
    const html = await container.renderToString(Hero)
    expect(html).toContain('src="/logo-mark.svg"')
    expect(html).toMatch(/src="\/logo-wordmark.svg" alt="OpenWaggle"/)
  })

  it('offers a Download button that stays on the site, with every platform as a secondary link', async () => {
    const html = await heroHtml()
    const download = openingTag(html, 'download')
    expect(download).toContain('id="download"')
    const button = html.match(
      /<a\b[^>]*data-app-download[^>]*>\s*<span data-app-download-label>Download OpenWaggle<\/span>/,
    )?.[0]
    // Without a script, /download picks the installer from the request headers.
    expect(button).toContain('href="/download"')
    expect(button).not.toContain('target="_blank"')
    expect(html).not.toContain('github.com/OpenWaggle/OpenWaggle/releases')
    for (const [platform, name] of [
      ['mac-arm64', 'macOS (Apple silicon)'],
      ['mac-x64', 'macOS (Intel)'],
      ['windows', 'Windows'],
      ['linux', 'Linux (AppImage)'],
    ]) {
      expect(html).toMatch(
        new RegExp(
          `data-app-download-alternative="${platform}"[^>]*>\\s*<a href="/download\\?platform=${platform}"[^>]*>${name.replace(/[()]/g, '\\$&')}</a>`,
        ),
      )
    }
  })

  it('labels Windows experimental and unsigned wherever it is offered', async () => {
    const html = await heroHtml()
    expect(html).toMatch(
      /platform=windows"[^>]*>Windows<\/a><span> · experimental \(unsigned\)<\/span>/,
    )
    // Without a script the button cannot tell Windows, so every visitor sees the caveat.
    expect(html).toMatch(
      /<noscript>\s*<p[^>]*>Windows support is experimental and the installer is unsigned/,
    )
    expect(html).toMatch(
      /data-app-download-note="windows" hidden[^>]*>\s*Windows support is experimental and the installer is unsigned/,
    )
  })

  it('labels the background motion control without a visible caption', async () => {
    const container = await AstroContainer.create()
    const html = await container.renderToString(Hero)
    const control = openingTag(html, 'honeycomb-motion')
    expect(control).toContain('aria-pressed="false"')
    expect(control).toContain('aria-label="Pause background animation"')
    expect(html).not.toContain('Inside OpenWaggle')
  })
})
