/** What first reached a change request link, so its preview opens as that asked. */
export type LinkArming =
  | { readonly by: 'pointer' | 'focus' }
  | { readonly by: 'menu'; readonly x: number; readonly y: number }

/** The request link the person reached last, and how; `id` tells two reaches of one link apart. */
export interface ArmedLink {
  readonly anchor: HTMLAnchorElement
  readonly arming: LinkArming
  readonly id: number
  /** The person pressed it before its preview could take the press: the preview acts on it. */
  readonly clicked: boolean
}
