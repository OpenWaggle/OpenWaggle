/**
 * Opt-in Host-managed local embeddings capability (`openwaggle.embeddings`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.embeddings` in `openwaggle.extension.json` and call
 * `context.sdk.embeddings?.info()` / `embed(...)` to share OpenWaggle's local embedding model
 * instead of bundling duplicate model weights.
 */

export type ExtensionEmbeddingsUnavailableState = 'missing' | 'downloading' | 'offline' | 'failed'

export interface ExtensionEmbeddingsUnavailable {
  readonly available: false
  readonly state: ExtensionEmbeddingsUnavailableState
  readonly message?: string
}

export interface ExtensionEmbeddingsAvailableInfo {
  readonly available: true
  readonly modelId: string
  readonly dimensions: number
}

export type ExtensionEmbeddingsInfo =
  | ExtensionEmbeddingsAvailableInfo
  | ExtensionEmbeddingsUnavailable

export type ExtensionEmbeddingsPurpose = 'query' | 'passage'

export interface ExtensionEmbeddingsEmbedRequest {
  readonly texts: readonly string[]
  readonly purpose: ExtensionEmbeddingsPurpose
}

export interface ExtensionEmbeddingsAvailableResult {
  readonly available: true
  readonly modelId: string
  readonly dimensions: number
  readonly vectors: readonly (readonly number[])[]
}

export type ExtensionEmbeddingsEmbedResult =
  | ExtensionEmbeddingsAvailableResult
  | ExtensionEmbeddingsUnavailable

export interface ExtensionEmbeddingsSdk {
  /** Report whether the Host local embedding model is ready or why it is currently unavailable. */
  readonly info: () => Promise<ExtensionEmbeddingsInfo>
  /** Embed one or more strings for retrieval (`'query'`) or indexing (`'passage'`). */
  readonly embed: (
    request: ExtensionEmbeddingsEmbedRequest,
  ) => Promise<ExtensionEmbeddingsEmbedResult>
}
