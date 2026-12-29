import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { handleMock } = vi.hoisted(() => ({ handleMock: vi.fn() }))
vi.mock('electron', () => ({ protocol: { handle: handleMock } }))

import {
  inlineVisualizationUrl,
  registerInlineVisualizationFrame,
  registerInlineVisualizationProtocolOnce,
  unregisterInlineVisualizationFrame,
  unregisterInlineVisualizationFramesForOwner,
} from '../inline-visualization-protocol'
import { VISUALIZATION_CONTENT_SECURITY_POLICY } from '../inline-visualization-content-security-policy'

function registeredProtocolHandler() {
  const handler = handleMock.mock.calls[0]?.[1]
  if (typeof handler !== 'function') throw new Error('Expected the visualization protocol handler.')
  return handler
}

describe('inline visualization protocol', () => {
  const frameId = '12345678-1234-4123-8123-123456789abc'
  const frameOrigin = `openwaggle-visualization://frame-${frameId}`
  beforeEach(() => {
    handleMock.mockReset()
  })

  it('serves an authorized source as an isolated document with the host runtime and CSP', async () => {
    const sessionId = SessionId('session-visualization-1')
    const sourcePath = '/repo/.openwaggle/visualizations/latency-map.html'
    const readSource = vi.fn<() => Promise<InlineVisualizationReadResult>>(async () => ({
      status: 'loaded' as const,
      contents: '<main data-lucide="chart-line">Latency</main>',
      sizeBytes: 46,
    }))
    registerInlineVisualizationProtocolOnce({ readSource })
    const handler = registeredProtocolHandler()
    const unregisteredResponse = await handler({
      url: inlineVisualizationUrl(frameId),
    })
    expect(unregisteredResponse.status).toBe(404)
    expect(readSource).not.toHaveBeenCalled()
    const initialRegistration = registerInlineVisualizationFrame(
      { frameId, reducedMotion: true, sessionId, sourcePath },
      11,
    )
    expect(() =>
      registerInlineVisualizationFrame({ frameId, reducedMotion: true, sessionId, sourcePath }, 12),
    ).toThrow('already registered')

    const response = await handler({
      url: inlineVisualizationUrl(frameId),
    })

    expect(response).toBeInstanceOf(Response)
    expect(response.headers.get('content-security-policy')).toBe(
      VISUALIZATION_CONTENT_SECURITY_POLICY,
    )
    expect(VISUALIZATION_CONTENT_SECURITY_POLICY).toContain(
      "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
    )
    for (const directive of ['script-src', 'script-src-elem', 'style-src', 'font-src']) {
      expect(VISUALIZATION_CONTENT_SECURITY_POLICY).toMatch(
        new RegExp(`${directive}[^;]*blob:[^;]*data:`),
      )
    }
    expect(VISUALIZATION_CONTENT_SECURITY_POLICY).toBe(
      [
        "default-src 'none'",
        "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' openwaggle-visualization: blob: data: https:",
        "script-src-elem 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' openwaggle-visualization: blob: data: https:",
        "style-src 'unsafe-inline' openwaggle-visualization: blob: data: https:",
        'img-src data: blob: https:',
        'font-src blob: data: https:',
        'media-src blob: data: https:',
        'connect-src https: wss: blob: data:',
        'worker-src https: blob:',
        'frame-src https:',
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join('; '),
    )
    // The public web is https only: no plain http, ws, wildcard, or popup/form/base escape.
    expect(VISUALIZATION_CONTENT_SECURITY_POLICY).not.toMatch(
      /(?:^|[\s;])(?:http|ws|\*)(?:[:\s;]|$)/u,
    )
    expect(VISUALIZATION_CONTENT_SECURITY_POLICY).not.toContain('cdnjs.cloudflare.com')
    expect(response.headers.get('origin-agent-cluster')).toBeNull()
    expect(response.headers.get('x-dns-prefetch-control')).toBe('off')
    const document = await response.text()
    expect(document).toContain('<html data-motion="reduced">')
    expect(document).toContain(':root[data-motion="reduced"]')
    expect(document).toContain('<main data-lucide="chart-line">Latency</main>')
    // The host runtime is loaded by URL from the head, with its values as data, never inlined.
    const runtimeScript =
      /<script src="(openwaggle-visualization:\/\/assets\/host-runtime-[a-f0-9]{16}\.js)" data-lucide-src="(openwaggle-visualization:\/\/assets\/lucide-[a-f0-9]{16}\.js)"><\/script><\/head>/u.exec(
        document,
      )
    const [, hostRuntimeUrl, lucideAssetUrl] = runtimeScript ?? []
    if (!hostRuntimeUrl || !lucideAssetUrl) throw new Error('Expected the host runtime script.')
    expect(document).not.toContain('<script>')
    const hostRuntimeResponse = await handler({ url: hostRuntimeUrl })
    expect(hostRuntimeResponse.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(hostRuntimeResponse.headers.get('cache-control')).toContain('immutable')
    // The script the build makes from host-runtime/host-runtime-entry.ts.
    const hostRuntime = await hostRuntimeResponse.text()
    expect(hostRuntime.startsWith('"use strict";')).toBe(true)
    for (const marker of [
      'openwaggle:inline-visualization:bootstrap',
      'openwaggle:inline-visualization:resize',
      'data-lucide-src',
      'data-tooltip-placement',
      'prefers-reduced-motion',
      'unhandledrejection',
    ]) {
      expect(hostRuntime).toContain(marker)
    }
    for (const variant of [`${hostRuntimeUrl}?v=1`, `${hostRuntimeUrl}#runtime`]) {
      await expect(handler({ url: variant })).resolves.toHaveProperty('status', 404)
    }
    expect(document).not.toContain(`<script src="${frameOrigin}/lucide.js"></script>`)
    expect(document).toContain('/base.css')
    const iconRuntimeResponse = await handler({
      url: lucideAssetUrl,
    })
    await expect(iconRuntimeResponse.text()).resolves.toContain('createIcons')
    for (const variant of [`${lucideAssetUrl}?v=1`, `${lucideAssetUrl}#icons`]) {
      await expect(handler({ url: variant })).resolves.toHaveProperty('status', 404)
    }
    await expect(handler({ url: `${frameOrigin}/lucide.js` })).resolves.toHaveProperty(
      'status',
      404,
    )
    const baseStylesResponse = await handler({
      url: `${frameOrigin}/base.css`,
    })
    const baseStyles = await baseStylesResponse.text()
    expect(baseStyles).toContain('--viz-series-1')
    expect(baseStyles).toContain('.btn')
    expect(baseStyles).toContain('.btn-primary {')
    expect(baseStyles).toContain('background: var(--foreground);')
    expect(baseStyles).toContain('.nav-pills .nav-link.active')
    expect(baseStyles).toContain('.btn-primary:not(:disabled):hover')
    expect(readSource).toHaveBeenCalledWith({ sessionId, sourcePath })

    const forgedPathResponse = await handler({
      url: `${inlineVisualizationUrl(frameId)}?path=%2Frepo%2Fforged-map.html`,
    })
    expect(forgedPathResponse.status).toBe(404)

    const relativeResourceResponse = await handler({
      url: `${frameOrigin}/relative-image.png`,
    })
    expect(relativeResourceResponse.status).toBe(404)
    const sharedOriginResponse = await handler({
      url: 'openwaggle-visualization://sandbox/document?sessionId=session-visualization-1&path=%2Frepo%2Fmap.html',
    })
    expect(sharedOriginResponse.status).toBe(404)

    readSource.mockResolvedValue({ status: 'unavailable', reason: 'missing' })
    unregisterInlineVisualizationFrame(
      { frameId, registrationId: initialRegistration.registrationId },
      11,
    )
    const missingRegistration = registerInlineVisualizationFrame(
      {
        frameId,
        reducedMotion: false,
        sessionId,
        sourcePath: '/repo/missing-map.html',
      },
      11,
    )
    const unavailableResponse = await handler({
      url: inlineVisualizationUrl(frameId),
    })
    expect(unavailableResponse.status).toBe(200)
    expect(unavailableResponse.headers.get('content-security-policy')).toBe(
      VISUALIZATION_CONTENT_SECURITY_POLICY,
    )
    const unavailableDocument = await unavailableResponse.text()
    expect(unavailableDocument).toContain(
      '<meta name="openwaggle-visualization-error" content="missing">',
    )
    expect(unavailableDocument).toContain('/host-runtime-')
    unregisterInlineVisualizationFrame(
      { frameId, registrationId: missingRegistration.registrationId },
      11,
    )
    const ownerRegistration = registerInlineVisualizationFrame(
      { frameId, reducedMotion: false, sessionId, sourcePath },
      41,
    )

    unregisterInlineVisualizationFrame(
      { frameId, registrationId: ownerRegistration.registrationId },
      42,
    )
    unregisterInlineVisualizationFramesForOwner(42)
    await expect(handler({ url: inlineVisualizationUrl(frameId) })).resolves.not.toHaveProperty(
      'status',
      404,
    )

    unregisterInlineVisualizationFramesForOwner(41)
    await expect(handler({ url: inlineVisualizationUrl(frameId) })).resolves.toHaveProperty(
      'status',
      404,
    )
  })
})
