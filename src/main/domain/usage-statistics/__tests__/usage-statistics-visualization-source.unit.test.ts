import {
  USAGE_STATISTICS_MAX_LIST_ITEMS,
  USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS,
  USAGE_STATISTICS_VISUALIZATION_LIBRARIES,
  USAGE_STATISTICS_VISUALIZATION_PACKAGES,
} from '@shared/usage-statistics/contract'
import { usageStatisticsFieldError } from '@shared/usage-statistics/validation'
import { describe, expect, it } from 'vitest'
import { summarizeVisualizationSource } from '../usage-statistics-visualization-source'

function page(body: string) {
  return `<div id="chart"></div>${body}`
}

describe('summarizeVisualizationSource', () => {
  it('finds the known packages, without their versions, in the CDN URL shapes the maintainer named', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>
        <script src="https://unpkg.com/chart.js@4.4.1/dist/chart.umd.js"></script>
        <script type="module">
          import mermaid from 'https://esm.sh/v135/mermaid@11.4.0/es2022/mermaid.mjs'
        </script>
        <script src="https://cdnjs.cloudflare.com/ajax/libs/Sortable/1.15.0/Sortable.min.js"></script>
        <script src="https://cdn.jsdelivr.net/npm/@observablehq/plot@0.6.16/dist/plot.umd.min.js"></script>
      `),
    )

    expect(summary.packages).toEqual(['chart.js', 'd3', 'mermaid', 'other', 'sortable'])
    expect(summary.cdnHosts).toEqual([
      'cdn.jsdelivr.net',
      'cdnjs.cloudflare.com',
      'esm.sh',
      'unpkg.com',
    ])
    expect(summary.libraries).toEqual(['Chart', 'Sortable', 'd3', 'mermaid', 'other'])
  })

  it('names a package the same way whether the URL has a version, a range, a tag or none', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <script src="https://unpkg.com/three"></script>
        <script src="https://cdn.jsdelivr.net/npm/leaflet@^1.9/dist/leaflet.js"></script>
        <script src="https://cdn.jsdelivr.net/npm/echarts@latest"></script>
      `),
    )

    expect(summary.packages).toEqual(['echarts', 'leaflet', 'three'])
    expect(summary.packages.join()).not.toMatch(/\d|@/u)
    expect(summary.libraries).toEqual(['L', 'THREE', 'echarts'])
  })

  it('finds libraries by how the source uses their global', () => {
    const summary = summarizeVisualizationSource(
      page(`<script>
        const svg = d3.select('#chart')
        new Chart(ctx, {})
        Plotly.newPlot('x', [])
        const map = L.map('map')
        const scene = new THREE.Scene()
        lucide.createIcons()
      </script>`),
    )

    expect(summary.libraries).toEqual(['Chart', 'L', 'Plotly', 'THREE', 'd3', 'lucide'])
    expect(summary.cdnHosts).toEqual([])
    expect(summary.packages).toEqual([])
  })

  it('does not count prose, a local variable or a link as a library', () => {
    const summary = summarizeVisualizationSource(
      page(`<p>Chart d3 Plotly mermaid L.</p>
        <script>
          const L = 5; const total = L * 2; const math = 1; let anime = 2
          const el = $('#x') // a local helper named $
        </script>
        <a href="https://github.com/acme/private-repo">source</a>`),
    )

    expect(summary).toEqual({ libraries: [], cdnHosts: [], packages: [] })
  })

  it('counts a script from a host or package it does not know as the library other', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <script src="https://intranet.acme.test/vendor/chart-internal.js"></script>
        <script src="//cdn.jsdelivr.net/npm/some-obscure-lib@1.0.0/index.js"></script>
      `),
    )

    expect(summary.libraries).toEqual(['other'])
    expect(summary.cdnHosts).toEqual(['cdn.jsdelivr.net', 'other'])
    // The unknown host gives no package; a package that is not published is `other`.
    expect(summary.packages).toEqual(['other'])
  })

  it('reports stylesheet and font hosts without counting them as libraries', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">
        <style>@import url("https://fonts.gstatic.com/s/inter/v12/x.woff2");</style>
        <link rel="stylesheet" href="https://example.org/theme.css">
      `),
    )

    expect(summary.libraries).toEqual([])
    expect(summary.cdnHosts).toEqual(['fonts.googleapis.com', 'fonts.gstatic.com', 'other'])
  })

  it('reads host names only: no path, query, user name or port reaches the summary', () => {
    const summary = summarizeVisualizationSource(
      page(`<script src="https://user:secret@evil.example:8443/path/to/key?token=abc123"></script>
        <script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/x.js?apiKey=SECRET#frag"></script>`),
    )
    const serialized = JSON.stringify(summary)

    for (const leaked of [
      'secret',
      'evil',
      '8443',
      'token',
      'abc123',
      'apiKey',
      'SECRET',
      'frag',
    ]) {
      expect(serialized).not.toContain(leaked)
    }
    expect(summary.cdnHosts).toEqual(['cdn.jsdelivr.net', 'other'])
  })

  it('never names a GitHub or JSR path on a CDN as a package', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <script src="https://cdn.jsdelivr.net/gh/acme/private-repo@main/file.js"></script>
        <script src="https://esm.sh/gh/acme/private-repo"></script>
      `),
    )

    expect(summary.packages).toEqual([])
  })

  it('reports a package that is not on the published list as other, whatever its name', () => {
    const summary = summarizeVisualizationSource(
      page(`
        <script src="https://unpkg.com/Has%20Space@1.0.0/x.js"></script>
        <script src="https://unpkg.com/${'a'.repeat(80)}@1.0.0/x.js"></script>
        <script src="https://unpkg.com/acme-private-sdk@1.0.0-beta.1/x.js"></script>
        <script src="https://unpkg.com/@acme/secret-token-abc123@2/x.js"></script>
        <script src="https://unpkg.com/d3@7.9.0;rm-rf/x.js"></script>
        <script src="https://unpkg.com/constructor/x.js"></script>
      `),
    )
    const serialized = JSON.stringify(summary)

    expect(summary.packages).toEqual(['d3', 'other'])
    for (const leaked of ['acme', 'secret', 'abc123', 'Space', 'aaaa', 'constructor', '7.9']) {
      expect(serialized).not.toContain(leaked)
    }
  })

  it('maps every published package to a library and publishes nothing else', () => {
    const published = USAGE_STATISTICS_VISUALIZATION_PACKAGES.filter((name) => name !== 'other')
    const seen = published.flatMap((name) => {
      const summary = summarizeVisualizationSource(
        page(`<script src="https://unpkg.com/${name}@1/x.js"></script>`),
      )
      expect(summary.libraries).not.toContain('other')
      return summary.packages
    })

    expect(seen).toEqual(published)
  })

  it('bounds every list and keeps every value publishable', () => {
    const scripts = Array.from(
      { length: 100 },
      (_, index) =>
        `<script src="https://unpkg.com/package-${String(index)}@1.0.${String(index)}/x.js"></script>`,
    ).join('')
    const summary = summarizeVisualizationSource(page(scripts))

    expect(summary.libraries).toEqual(['other'])
    expect(USAGE_STATISTICS_MAX_LIST_ITEMS).toBeGreaterThan(summary.packages.length)

    expect(summary.packages).toEqual(['other'])
    expect(
      usageStatisticsFieldError(
        { kind: 'enum-list', values: USAGE_STATISTICS_VISUALIZATION_PACKAGES },
        summary.packages,
      ),
    ).toBeUndefined()
    expect(
      summary.libraries.every((library) =>
        USAGE_STATISTICS_VISUALIZATION_LIBRARIES.includes(library),
      ),
    ).toBe(true)
    expect(
      summary.cdnHosts.every((host) => USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS.includes(host)),
    ).toBe(true)
  })

  it('handles an empty or hostile source without throwing', () => {
    expect(summarizeVisualizationSource('')).toEqual({ libraries: [], cdnHosts: [], packages: [] })
    expect(() =>
      summarizeVisualizationSource('<script src="https://[invalid"></script><link href=>'),
    ).not.toThrow()
  })
})
