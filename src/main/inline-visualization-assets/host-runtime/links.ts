import type { InlineVisualizationFrame, PostToHost } from './frame'

const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024
/** Bytes per `String.fromCharCode` call, below the engine's argument limit. */
const BINARY_CHUNK_BYTES = 32768

async function downloadAnchor(
  frame: InlineVisualizationFrame,
  post: PostToHost,
  anchor: HTMLAnchorElement,
) {
  try {
    const url = new URL(anchor.href)
    if (url.protocol !== 'blob:' && url.protocol !== 'data:') return
    const response = await frame.fetch(url)
    const blob = await response.blob()
    if (blob.size > MAX_DOWNLOAD_BYTES) return
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += BINARY_CHUNK_BYTES) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + BINARY_CHUNK_BYTES))
    }
    post('openwaggle:inline-visualization:download', {
      suggestedName: anchor.download || 'visualization-download',
      mimeType: blob.type || 'application/octet-stream',
      base64Data: frame.btoa(binary),
    })
  } catch {
    // Unsupported and invalid downloads fail closed.
  }
}

/**
 * Links never navigate the frame: a trusted click with user activation asks the host to open the
 * link, or to save a `blob:` or `data:` download of at most 5 MiB.
 */
export function installLinks(
  frame: InlineVisualizationFrame,
  post: PostToHost,
  hasTrustedUserActivation: () => boolean,
) {
  frame.document.addEventListener('click', (event) => {
    const target = event.target instanceof frame.Element ? event.target.closest('a[href]') : null
    if (!(target instanceof frame.HTMLAnchorElement)) return
    const rawHref = target.getAttribute('href')
    if (!rawHref || rawHref.startsWith('#')) return
    event.preventDefault()
    if (!event.isTrusted || !hasTrustedUserActivation()) return
    if (target.hasAttribute('download')) {
      void downloadAnchor(frame, post, target)
      return
    }
    post('openwaggle:inline-visualization:open-link', { url: target.href })
  })
}
