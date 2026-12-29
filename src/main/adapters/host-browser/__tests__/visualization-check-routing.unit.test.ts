import { describe, expect, it } from 'vitest'
import {
  baseStyleAsset,
  hostRuntimeUrl,
  lucideRuntimeUrl,
} from '../../../inline-visualization-frame-document'
import {
  CHECK_ASSETS_ORIGIN,
  CHECK_HOST_SCRIPT_URL,
  CHECK_PAGE_ORIGIN,
  checkFrameDocumentUrl,
  checkFrameOrigin,
} from '../visualization-check-host-page'
import {
  checkContentSecurityPolicy,
  type CheckServedSite,
  serveCheckRequest,
} from '../visualization-check-routing'

const FRAME_ID = '0a1b2c3d-0000-4000-8000-000000000001'
const SITE: CheckServedSite = {
  frameId: FRAME_ID,
  appearance: 'dark',
  contents: '<div id="a">hello</div>',
  lucide: { body: 'window.lucide = {}', digest: 'abc123' },
}

describe('the requests a Visualization check serves itself', () => {
  it('serves the host page with the frame, theme and limits in its script tag', () => {
    const page = serveCheckRequest(SITE, `${CHECK_PAGE_ORIGIN}/`)
    expect(page?.status).toBe(200)
    expect(page?.body).toContain(CHECK_HOST_SCRIPT_URL)
    expect(page?.body).toContain('data-unresponsive-ms="10000"')
    expect(page?.body).toContain('color-scheme:dark')
    expect(page?.body).toContain(checkFrameDocumentUrl(FRAME_ID))
  })

  it('serves the check page script', () => {
    const script = serveCheckRequest(SITE, CHECK_HOST_SCRIPT_URL)
    const headers: Readonly<Record<string, string>> | undefined = script?.headers
    expect(headers?.['content-type']).toContain('javascript')
    expect(script?.body.length).toBeGreaterThan(100)
  })

  it('serves the frame document with the transcript frame document and its content policy', () => {
    const document = serveCheckRequest(SITE, checkFrameDocumentUrl(FRAME_ID))
    expect(document?.status).toBe(200)
    expect(document?.body).toContain('<div id="a">hello</div>')
    expect(document?.body).toContain(hostRuntimeUrl(CHECK_ASSETS_ORIGIN))
    const headers: Readonly<Record<string, string>> | undefined = document?.headers
    expect(headers?.['content-security-policy']).toBe(checkContentSecurityPolicy(FRAME_ID))
  })

  it("names the check's own origins where the app's policy names its scheme", () => {
    const policy = checkContentSecurityPolicy(FRAME_ID)
    expect(policy).toContain(CHECK_ASSETS_ORIGIN)
    expect(policy).toContain(checkFrameOrigin(FRAME_ID))
    expect(policy).toContain("default-src 'none'")
    expect(policy).not.toContain('openwaggle-visualization:')
  })

  it("serves the frame's base stylesheet and the shared runtime assets", () => {
    expect(serveCheckRequest(SITE, `${checkFrameOrigin(FRAME_ID)}/base.css`)?.body).toBe(
      baseStyleAsset().body,
    )
    expect(serveCheckRequest(SITE, hostRuntimeUrl(CHECK_ASSETS_ORIGIN))?.status).toBe(200)
    expect(serveCheckRequest(SITE, lucideRuntimeUrl(CHECK_ASSETS_ORIGIN, 'abc123'))?.body).toBe(
      'window.lucide = {}',
    )
  })

  it('answers 404 for an unknown file on its origins, and for another frame', () => {
    expect(serveCheckRequest(SITE, `${CHECK_PAGE_ORIGIN}/other`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${checkFrameOrigin(FRAME_ID)}/document?x=1`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${CHECK_ASSETS_ORIGIN}/nope.js`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${checkFrameOrigin('other')}/document`)?.status).toBe(404)
  })

  it('leaves the public web to the network', () => {
    expect(serveCheckRequest(SITE, 'https://cdn.jsdelivr.net/npm/d3@7')).toBeNull()
  })
})
