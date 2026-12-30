import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  openInlineVisualizationInBrowser,
  renderStandaloneInlineVisualizationHtml,
} from '../inline-visualization-open-in-browser'

const tempDirs: string[] = []

async function makeTempRoot() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-viz-browser-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('openInlineVisualizationInBrowser', () => {
  it('wraps a fragment in a sandboxed srcdoc document with theme, styles, lucide, and kit', () => {
    const html = renderStandaloneInlineVisualizationHtml({
      contents: '<h1>Latency</h1>',
      title: 'Latency "p95"',
      theme: 'dark',
      stylesheet: 'body{color:red}',
      lucideRuntime: 'window.lucide = "</script>";',
      kitRuntime: 'window.__kit = true;',
    })

    expect(html).toContain('data-theme="dark"')
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('allow-same-origin')
    expect(html).toContain("frame-src 'self' https:")
    expect(html).toContain('title="Latency &quot;p95&quot;"')
    expect(html).toContain('&lt;h1&gt;Latency&lt;/h1&gt;')
    expect(html).toContain('&lt;\\/script')
  })

  it('authorizes source reads, writes a private standalone HTML file, prunes stale files, and opens it via openPath', async () => {
    const tempRoot = await makeTempRoot()
    const targetDir = path.join(tempRoot, 'tmp', 'visualizations')
    await fs.mkdir(targetDir, { recursive: true })
    const staleFile = path.join(targetDir, 'old-export.html')
    await fs.writeFile(staleFile, '<p>old</p>', 'utf8')
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000)
    await fs.utimes(staleFile, twoDaysAgo, twoDaysAgo)

    const readSource = vi.fn(async () => ({
      status: 'loaded' as const,
      contents: '<p>Chart content</p>',
      sizeBytes: 20,
    }))
    const openFile = vi.fn(async (_targetPath: string) => '')

    const opened = await openInlineVisualizationInBrowser(
      {
        sessionId: 'session-1',
        sourcePath: '/work/chart.html',
        title: 'Retry Latency!',
        theme: 'light',
      },
      {
        readSource,
        loadLucide: async () => ({ body: 'window.lucide={};' }),
        openFile,
        tempRoot,
      },
    )

    expect(opened).toBe(true)
    expect(readSource).toHaveBeenCalledWith({
      sessionId: 'session-1',
      sourcePath: '/work/chart.html',
    })
    expect(openFile).toHaveBeenCalledOnce()
    const openedPath = openFile.mock.calls[0]?.[0] ?? ''
    expect(openedPath).toContain(path.join(tempRoot, 'tmp', 'visualizations', 'retry-latency-'))
    expect(openedPath.endsWith('.html')).toBe(true)
    const written = await fs.readFile(openedPath, 'utf8')
    expect(written).toContain('data-theme="light"')
    expect(written).toContain('Chart content')
    await expect(fs.stat(staleFile)).rejects.toThrow()
  })

  it('fails closed when the source is unavailable or openPath reports an error', async () => {
    const tempRoot = await makeTempRoot()
    await expect(
      openInlineVisualizationInBrowser(
        {
          sessionId: 'session-1',
          sourcePath: '/work/missing.html',
          title: 'Missing',
          theme: 'light',
        },
        {
          readSource: async () => ({ status: 'unavailable', reason: 'missing' }),
          loadLucide: async () => ({ body: '' }),
          openFile: async () => '',
          tempRoot,
        },
      ),
    ).rejects.toThrow('missing')

    await expect(
      openInlineVisualizationInBrowser(
        {
          sessionId: 'session-1',
          sourcePath: '/work/chart.html',
          title: 'Chart',
          theme: 'dark',
        },
        {
          readSource: async () => ({ status: 'loaded', contents: '<p>ok</p>', sizeBytes: 9 }),
          loadLucide: async () => ({ body: '' }),
          openFile: async () => 'No browser available',
          tempRoot,
        },
      ),
    ).rejects.toThrow('No browser available')
  })
})
