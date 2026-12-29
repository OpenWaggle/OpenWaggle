import { describe, expect, it } from 'vitest'
import {
  filenameFinding,
  staticVisualizationFindings,
  visualizationReferenceLine,
} from '../visualization-check-static'

const MEGABYTE = 1024 * 1024
const CLEAN = '<div id="chart"><svg width="10" height="10"></svg></div>\n<script>1+1</script>'

function findingsOf(contents: string, options: { sourcePath?: string; sizeBytes?: number } = {}) {
  return staticVisualizationFindings({
    sourcePath: options.sourcePath ?? '/work/chart.html',
    contents,
    sizeBytes: options.sizeBytes ?? contents.length,
  })
}

function codesOf(contents: string, options: { sourcePath?: string; sizeBytes?: number } = {}) {
  return findingsOf(contents, options).map((finding) => finding.code)
}

describe('the static rules of the Visualization check', () => {
  it('find nothing in a clean fragment', () => {
    expect(findingsOf(CLEAN)).toEqual([])
  })

  describe('file name', () => {
    it.each(['chart.html', 'sales-by-region.html', 'a1-b2.html'])('accept %s', (name) => {
      expect(filenameFinding(`/work/${name}`)).toBeNull()
    })

    it.each([
      'Chart.html',
      'my_chart.html',
      'my chart.html',
      'chart.htm',
      'chart.v2.html',
      '-a.html',
      'a--b.html',
    ])('refuse %s with the fix', (name) => {
      const finding = filenameFinding(`/work/${name}`)
      expect(finding?.severity).toBe('failure')
      expect(finding?.code).toBe('invalid-filename')
      expect(finding?.message).toContain(`"${name}"`)
      expect(finding?.message).toContain('Rename the file')
    })

    it('reads the name after a Windows separator too', () => {
      expect(filenameFinding(String.raw`C:\work\chart.html`)).toBeNull()
    })
  })

  describe('viewport height units', () => {
    it.each(['100vh', '50dvh', '80svh', '100lvh', '20vb', '50vmax', '.5vh', '12.5vh'])(
      'fail on %s with a fix',
      (value) => {
        const finding = findingsOf(`<div id="a" style="height:${value}"></div>`).find(
          (entry) => entry.code === 'viewport-height-unit',
        )
        expect(finding?.severity).toBe('failure')
        expect(finding?.message).toContain(value)
        expect(finding?.message).toContain('fixed px height')
      },
    )

    it('counts the uses and names the line of the first', () => {
      const finding = findingsOf(
        '<div id="a">\n<style>#a{height:100vh} #a b{min-height:50vh}</style></div>',
      ).find((entry) => entry.code === 'viewport-height-unit')
      expect(finding?.line).toBe(2)
      expect(finding?.message).toContain('(2 uses)')
    })

    it.each(['10px', '1.5rem', '100vw', '50%', 'vh-ratio', '--vh', 'x100vh'])(
      'let %s through',
      (value) => {
        expect(codesOf(`<div id="a" style="height:${value}"></div>`)).not.toContain(
          'viewport-height-unit',
        )
      },
    )

    it('ignores viewport-like units outside CSS contexts (HTML text, SVG labels, script data)', () => {
      const markup = [
        '<div id="a">',
        '  <p>Peak rating: 50Vmax at 3.3Vb</p>',
        '  <p>avoid 100vh in CSS</p>',
        '  <svg><text>50Vmax 3.3Vb</text></svg>',
        '  <style>/* 100vh in a comment */ .x { height: 200px; }</style>',
        '  <script>const notes = ["50Vmax", "3.3Vb", "avoid 100vh"];</script>',
        '</div>',
      ].join('\n')
      expect(codesOf(markup)).not.toContain('viewport-height-unit')
    })

    it('reports accurate 1-based line numbers for style blocks, inline style attributes, and JS style assignments', () => {
      const inStyleBlock = findingsOf(
        '<div id="a"></div>\n\n<style>.x { height: 100vh; }</style>',
      ).find((entry) => entry.code === 'viewport-height-unit')
      expect(inStyleBlock?.line).toBe(3)

      const inInlineStyle = findingsOf(
        '<div id="a">\n  <div style="min-height: 80dvh"></div>\n</div>',
      ).find((entry) => entry.code === 'viewport-height-unit')
      expect(inInlineStyle?.line).toBe(2)

      const inJsStyle = findingsOf(
        '<div id="a"></div>\n<script>\nconst el = document.getElementById("a");\nel.style.height = "60svh";\n</script>',
      ).find((entry) => entry.code === 'viewport-height-unit')
      expect(inJsStyle?.line).toBe(4)
    })
  })

  describe('a full document instead of a fragment', () => {
    it('warns and names the tags it found', () => {
      const finding = findingsOf(
        '<!DOCTYPE html><html><body><div id="a"></div></body></html>',
      ).find((entry) => entry.code === 'full-document')
      expect(finding?.severity).toBe('warning')
      expect(finding?.message).toContain('<!doctype html>, <html>, <body>')
    })

    it('does not mistake the word in a script for a document', () => {
      expect(codesOf('<div id="a"></div><script>const t="<body>"</script>')).not.toContain(
        'full-document',
      )
    })
  })

  describe('escaped literals', () => {
    it('fails on an escaped quote inside a tag', () => {
      const finding = findingsOf(String.raw`<div id=\"a\">x</div>`).find(
        (entry) => entry.code === 'escaped-literals',
      )
      expect(finding?.severity).toBe('failure')
      expect(finding?.message).toContain('a \\" inside a tag')
    })

    it('fails on a literal \\n between tags', () => {
      const finding = findingsOf(String.raw`<div id="a"></div>\n<p>x</p>`).find(
        (entry) => entry.code === 'escaped-literals',
      )
      expect(finding?.message).toContain('a literal \\n between tags')
    })

    it('leaves a \\n inside a script string alone', () => {
      expect(codesOf(String.raw`<div id="a"></div><script>log("a\n")</script>`)).not.toContain(
        'escaped-literals',
      )
    })
  })

  describe('size', () => {
    it('is silent up to 1 MB', () => {
      expect(codesOf(CLEAN, { sizeBytes: MEGABYTE })).toEqual([])
    })

    it('warns over 1 MB', () => {
      const finding = findingsOf(CLEAN, { sizeBytes: MEGABYTE + 1 }).find(
        (entry) => entry.code === 'source-large',
      )
      expect(finding?.severity).toBe('warning')
    })

    it('fails over 5 MB', () => {
      const findings = findingsOf(CLEAN, { sizeBytes: 5 * MEGABYTE + 1 })
      expect(findings.find((entry) => entry.code === 'source-too-large')?.severity).toBe('failure')
      expect(findings.map((entry) => entry.code)).not.toContain('source-large')
    })
  })

  describe('resource URLs', () => {
    it('fail on a plain http resource', () => {
      const finding = findingsOf(
        '<div id="a"></div><script src="http://cdn.example.com/x.js"></script>',
      ).find((entry) => entry.code === 'insecure-resource-url')
      expect(finding?.severity).toBe('failure')
      expect(finding?.message).toContain('https')
    })

    it.each([
      '<script src="http://localhost:3000/x.js"></script>',
      '<img src="https://127.0.0.1/x.png">',
      '<link rel="stylesheet" href="http://192.168.1.4/x.css">',
      '<style>@import url("https://10.0.0.5/a.css");</style>',
      '<script>fetch("https://169.254.169.254/latest")</script>',
      '<script>fetch("http://printer.local/status")</script>',
      '<script>fetch(`https://localhost`)</script>',
      '<script>fetch(`https://127.0.0.1`)</script>',
      '<div style="background:url(https://[::1]/a.png)"></div>',
    ])('fail on a local address in %s', (markup) => {
      expect(codesOf(`<div id="a"></div>${markup}`)).toContain('local-address-url')
    })

    it('let https public resources through, once per url', () => {
      const findings = findingsOf(
        '<div id="a"></div><script src="https://cdn.jsdelivr.net/npm/d3@7"></script><script>fetch("https://api.github.com/x")</script>',
      )
      expect(findings).toEqual([])
    })

    it('report a repeated url once', () => {
      const findings = findingsOf(
        '<div id="a"></div><img src="http://x.test/a.png"><img src="http://x.test/a.png">',
      ).filter((entry) => entry.code === 'insecure-resource-url')
      expect(findings).toHaveLength(1)
    })
  })

  describe('root element', () => {
    it('warns when the first element has no id', () => {
      const finding = findingsOf('<style>.a{}</style>\n<div class="a"></div>').find(
        (entry) => entry.code === 'root-without-id',
      )
      expect(finding?.severity).toBe('warning')
      expect(finding?.line).toBe(2)
      expect(finding?.message).toContain('<div>')
    })

    it('skips scripts, styles, links and comments before the root', () => {
      expect(
        codesOf(
          '<!-- <p>x</p> --><link rel="stylesheet" href="https://a.test/x.css"><style>.a{}</style><section id="r"></section>',
        ),
      ).toEqual([])
    })
  })

  it('reports each rule once for a source that breaks several', () => {
    const codes = codesOf('<html><div style="height:100vh"></div></html>', {
      sourcePath: '/work/Bad_Name.html',
    })
    expect(codes).toEqual(
      expect.arrayContaining([
        'invalid-filename',
        'viewport-height-unit',
        'full-document',
        'root-without-id',
      ]),
    )
  })
})

describe('the reference line of a Visualization check', () => {
  it('is the exact visualize line with the path', () => {
    expect(visualizationReferenceLine({ sourcePath: '/work/chart.html' })).toEqual({
      line: 'visualize{"path":"/work/chart.html"}',
    })
  })

  it('carries the title and wide mode', () => {
    expect(
      visualizationReferenceLine({
        sourcePath: '/work/chart.html',
        title: 'Latency',
        mode: 'wide',
      }),
    ).toEqual({ line: 'visualize{"path":"/work/chart.html","title":"Latency","mode":"wide"}' })
  })

  it('escapes what JSON escapes', () => {
    expect(
      visualizationReferenceLine({ sourcePath: '/work/chart.html', title: 'A "quoted" \\ title' })
        .line,
    ).toBe('visualize{"path":"/work/chart.html","title":"A \\"quoted\\" \\\\ title"}')
  })

  it('drops a title the parser refuses and says so', () => {
    const result = visualizationReferenceLine({
      sourcePath: '/work/chart.html',
      title: 'x'.repeat(300),
    })
    expect(result.line).toBe('visualize{"path":"/work/chart.html"}')
    expect(result.finding?.code).toBe('invalid-title')
    expect(result.finding?.severity).toBe('warning')
  })

  it('refuses a path that cannot be a reference', () => {
    const result = visualizationReferenceLine({ sourcePath: 'relative/chart.html' })
    expect(result.line).toBeUndefined()
    expect(result.finding?.code).toBe('invalid-reference')
    expect(result.finding?.severity).toBe('failure')
  })
})
