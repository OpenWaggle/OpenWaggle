import type { ClipboardImageBytes } from '@shared/types/clipboard'
import { Context } from 'effect'

/** Whether an encoded image reached the clipboard; `undecodable` leaves the clipboard as it was. */
export type ClipboardImageWrite = 'written' | 'undecodable'

/** The system clipboard (ADR 0064). Asynchronous, like Electron's W3C-shaped clipboard. */
export interface ClipboardShape {
  readonly readText: () => Promise<string>
  /** The clipboard's image as PNG bytes, or `null` when it holds none. */
  readonly readImage: () => Promise<ClipboardImageBytes | null>
  readonly writeText: (text: string) => Promise<void>
  /** Writes an encoded PNG, JPEG, GIF or WebP image as a bitmap. */
  readonly writeImage: (encodedImage: Uint8Array) => Promise<ClipboardImageWrite>
}

export class Clipboard extends Context.Service<Clipboard, ClipboardShape>()(
  '@openwaggle/Clipboard',
) {}
