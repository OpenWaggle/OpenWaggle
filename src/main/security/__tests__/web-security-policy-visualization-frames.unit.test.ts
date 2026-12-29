import { describe, expect, it } from 'vitest'
import {
  shouldBlockInlineVisualizationDocumentRequest,
  shouldBlockInlineVisualizationFrameNavigation,
} from '../web-security-policy'

const VISUALIZATION_URL = 'openwaggle-visualization://frame-a/document'

describe('frames nested in an inline visualization (ADR 0111)', () => {
  it('still blocks a visualization frame from navigating itself to an https page', () => {
    expect(
      shouldBlockInlineVisualizationFrameNavigation({
        isMainFrame: false,
        destinationUrl: 'https://example.com/page',
        frameUrl: VISUALIZATION_URL,
        frameIsVisualization: true,
        initiatorUrl: VISUALIZATION_URL,
      }),
    ).toBe(true)
  })

  it('lets a frame nested in a visualization load and navigate to https pages', () => {
    expect(
      shouldBlockInlineVisualizationFrameNavigation({
        isMainFrame: false,
        destinationUrl: 'https://player.example.com/embed',
        frameUrl: '',
        initiatorUrl: VISUALIZATION_URL,
      }),
    ).toBe(false)
    expect(
      shouldBlockInlineVisualizationFrameNavigation({
        isMainFrame: false,
        destinationUrl: 'https://player.example.com/next',
        frameUrl: 'https://player.example.com/embed',
        initiatorUrl: 'https://player.example.com/embed',
      }),
    ).toBe(false)
  })

  it('blocks a visualization from loading a nested frame over anything but https', () => {
    for (const destinationUrl of [
      'http://example.com/',
      'javascript:alert(1)',
      'data:text/html,x',
    ]) {
      expect(
        shouldBlockInlineVisualizationFrameNavigation({
          isMainFrame: false,
          destinationUrl,
          frameUrl: '',
          initiatorUrl: VISUALIZATION_URL,
        }),
      ).toBe(true)
    }
  })

  it('allows a visualization to embed an https frame but not an http or host one', () => {
    const request = (requestUrl: string) =>
      shouldBlockInlineVisualizationDocumentRequest({
        resourceType: 'subFrame',
        requestUrl,
        frameUrl: VISUALIZATION_URL,
      })

    expect(request('https://player.example.com/embed')).toBe(false)
    expect(request('http://player.example.com/embed')).toBe(true)
    expect(request('openwaggle-extension-frame://frame/escape')).toBe(true)
  })
})
